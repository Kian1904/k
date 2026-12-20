// src/core/plugins.ts — M92: plugin tool loader (DSH-style "everything is a plugin").
//
// Tool plugin = file .mjs di ~/.kian_data/plugins/<nama>.mjs yang export:
//
//   export default {
//     name: 'hello',                 // action name: ^[a-z][a-z0-9_]*$, bukan nama bawaan
//     summary: 'Sapa seseorang',     // 1 baris buat /plugin list
//     format: `Format hello:\nREASONING: <alasan singkat>\nACTION: hello\nTARGET: <nama>`,
//     async run(ctx) {               // ctx.args = { TARGET: 'x' } (semua field KEY: VALUE)
//       return { ok: true, output: `Halo ${ctx.args.TARGET}` };  // atau string biasa
//     },
//     needsApproval: false,          // opsional: true → lewat askApproval dulu
//   };
//
// Loader ini juga yang pegang state plugin (disabled + mode) di
// ~/.kian_data/plugins.json: {"disabled": [...], "mode": "minimal|standard|full"}.
//
// Written by K'

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  registerTool,
  unregisterTool,
  isBuiltinTool,
  setToolMode,
  getToolMode,
  type ToolMode,
} from './tool-registry.ts';

export interface PluginRunContext {
  /** Semua field KEY: VALUE dari balasan model (KEY uppercase, tanpa REASONING/ACTION). */
  args: Record<string, string>;
  /** Info step minimal (action, reasoning). */
  step: { action: string; reasoning?: string };
  cwd: string;
  workspaceRoot: string;
}

export type PluginRunResult = string | { ok?: boolean; output?: string; error?: string };

export interface ToolPlugin {
  name: string;
  summary: string;
  format: string;
  run: (ctx: PluginRunContext) => PluginRunResult | Promise<PluginRunResult>;
  needsApproval?: boolean;
  file?: string;
}

export interface PluginInfo {
  name: string;
  summary: string;
  enabled: boolean;
  file: string;
  error?: string;
}

export interface PluginState {
  disabled: string[];
  mode: ToolMode;
}

const NAME_RE = /^[a-z][a-z0-9_]*$/;

function homeDir(): string {
  return process.env.HOME || os.homedir();
}

export function pluginsDir(): string {
  return path.join(homeDir(), '.kian_data', 'plugins');
}

export function pluginStatePath(): string {
  return path.join(homeDir(), '.kian_data', 'plugins.json');
}

export function readPluginState(): PluginState {
  try {
    const raw = JSON.parse(fs.readFileSync(pluginStatePath(), 'utf8'));
    const disabled = Array.isArray(raw?.disabled) ? raw.disabled.map(String) : [];
    const mode = raw?.mode === 'minimal' || raw?.mode === 'standard' || raw?.mode === 'full' ? raw.mode : 'full';
    return { disabled, mode };
  } catch {
    return { disabled: [], mode: 'full' };
  }
}

export function writePluginState(state: PluginState): void {
  const file = pluginStatePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ disabled: state.disabled, mode: state.mode }, null, 2) + '\n', 'utf8');
}

/** Runtime map: nama action → definisi plugin (hanya yang aktif). */
const pluginRuns = new Map<string, ToolPlugin>();
let lastErrors: Array<{ file: string; name?: string; error: string }> = [];
let lastInfos: PluginInfo[] = [];
let loadedOnce = false;

function normalizePlugin(mod: any, file: string): { plugin?: ToolPlugin; error?: string } {
  const raw = mod?.default ?? mod?.plugin ?? mod;
  if (!raw || typeof raw !== 'object') return { error: 'export default harus object plugin' };
  const name = String(raw.name ?? '').trim();
  if (!NAME_RE.test(name)) return { error: `name invalid: "${name}" (pakai lowercase snake_case)` };
  if (typeof raw.format !== 'string' || !raw.format.trim()) return { error: 'format wajib string non-kosong' };
  if (typeof raw.run !== 'function') return { error: 'run wajib function' };
  return {
    plugin: {
      name,
      summary: String(raw.summary ?? '').slice(0, 200),
      format: raw.format,
      run: raw.run.bind(raw),
      needsApproval: raw.needsApproval === true,
      file,
    },
  };
}

/**
 * Muat ulang semua plugin dari pluginsDir(). Plugin yang di-disable tetap
 * terdaftar di info (/plugin list) tapi tidak masuk registry / prompt model.
 */
export async function loadPlugins(): Promise<{ loaded: string[]; disabled: string[]; errors: Array<{ file: string; error: string }> }> {
  // unload plugin lama dulu
  for (const name of [...pluginRuns.keys()]) unregisterTool(name);
  pluginRuns.clear();
  lastErrors = [];
  lastInfos = [];

  const state = readPluginState();
  setToolMode(state.mode);

  const dir = pluginsDir();
  const loaded: string[] = [];
  if (fs.existsSync(dir)) {
    let files: string[] = [];
    try { files = fs.readdirSync(dir).filter((f) => /\.(mjs|js)$/.test(f)).sort(); } catch { /* ignore */ }
    for (const f of files) {
      const file = path.join(dir, f);
      let mod: any;
      try {
        mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      } catch (err) {
        lastErrors.push({ file, error: `import gagal: ${(err as Error).message}` });
        continue;
      }
      const { plugin, error } = normalizePlugin(mod, file);
      if (!plugin) {
        lastErrors.push({ file, error: error || 'plugin invalid' });
        continue;
      }
      if (isBuiltinTool(plugin.name)) {
        lastErrors.push({ file, name: plugin.name, error: `nama "${plugin.name}" bentrok dengan tool bawaan` });
        continue;
      }
      const enabled = !state.disabled.includes(plugin.name);
      lastInfos.push({ name: plugin.name, summary: plugin.summary, enabled, file });
      if (!enabled) continue;
      registerTool({
        name: plugin.name,
        summary: plugin.summary || '(plugin)',
        format: plugin.format,
        group: 'plugin',
      });
      pluginRuns.set(plugin.name, plugin);
      loaded.push(plugin.name);
    }
  }

  lastInfos.sort((a, b) => a.name.localeCompare(b.name));
  loadedOnce = true;
  return { loaded, disabled: state.disabled, errors: lastErrors.map((e) => ({ file: e.file, error: e.error })) };
}

// Nama tool bawaan — dicek lewat isBuiltinTool() dari tool-registry.

/** Ambil definisi plugin aktif by nama action (undefined kalau bukan plugin aktif). */
export function getPlugin(name: string): ToolPlugin | undefined {
  return pluginRuns.get(String(name ?? '').trim());
}

export function isPluginAction(name: string): boolean {
  return pluginRuns.has(String(name ?? '').trim());
}

/** Info semua plugin (termasuk yang disabled / error) buat /plugin list. */
export function listPlugins(): PluginInfo[] {
  return [...lastInfos, ...lastErrors.filter((e) => !lastInfos.some((i) => i.file === e.file)).map((e) => ({
    name: e.name || path.basename(e.file).replace(/\.(mjs|js)$/, ''),
    summary: '',
    enabled: false,
    file: e.file,
    error: e.error,
  }))];
}

export function getPluginErrors(): Array<{ file: string; error: string }> {
  return lastErrors;
}

/** Idempotent: load sekali per proses (dipanggil planStep / repl). */
export async function ensurePluginsLoaded(): Promise<void> {
  if (loadedOnce) return;
  try { await loadPlugins(); } catch { /* plugin ga boleh matiin agent */ }
}

/** Enable/disable satu plugin → simpan state → reload. */
export async function setPluginEnabled(name: string, enabled: boolean): Promise<{ ok: boolean; error?: string }> {
  const target = String(name ?? '').trim();
  const state = readPluginState();
  const known = lastInfos.find((p) => p.name === target) || lastErrors.find((e) => e.name === target);
  if (!known) return { ok: false, error: `plugin "${target}" ga ada` };
  state.disabled = enabled
    ? state.disabled.filter((n) => n !== target)
    : [...new Set([...state.disabled, target])];
  writePluginState(state);
  await loadPlugins();
  return { ok: true };
}

/** Ganti mode tool + simpan ke state file (dipakai /plugin mode). */
export function setToolModePersisted(mode: ToolMode): ToolMode {
  const m = setToolMode(mode);
  const state = readPluginState();
  state.mode = m;
  writePluginState(state);
  return m;
}

export { getToolMode };

/**
 * Parse field generik dari balasan model buat plugin action:
 * semua baris `KEY: value` (KEY = UPPER_SNAKE) → args[KEY] = value.
 * `KEY: |` = blok multi-baris sampai baris KEY berikutnya / EOF.
 * REASONING dan ACTION không masuk args.
 */
export function parsePluginArgs(raw: string): Record<string, string> {
  const args: Record<string, string> = {};
  const lines = String(raw ?? '').split(/\r?\n/);
  let currentKey: string | null = null;
  let buf: string[] = [];
  const flush = () => {
    if (currentKey) {
      // dedent blok: buang indentasi minimum yang dipakai semua baris non-kosong
      const indents = buf.filter((l) => l.trim()).map((l) => (l.match(/^[ \t]*/) || [''])[0].length);
      const min = indents.length ? Math.min(...indents) : 0;
      args[currentKey] = buf.map((l) => l.slice(min)).join('\n').replace(/\s+$/, '');
    }
    currentKey = null;
    buf = [];
  };
  for (const line of lines) {
    const m = line.match(/^([A-Z][A-Z0-9_]*):\s*(.*)$/);
    if (m) {
      flush();
      const key = m[1];
      const value = m[2].trimEnd();
      if (key === 'REASONING' || key === 'ACTION') continue;
      if (value.trim() === '|') { currentKey = key; buf = []; }
      else args[key] = value.trim();
    } else if (currentKey) {
      buf.push(line);
    }
  }
  flush();
  return args;
}
