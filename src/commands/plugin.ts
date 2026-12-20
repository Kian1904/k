// src/commands/plugin.ts — /plugin command (M92: DSH-style tool plugin loader).
//
// /plugin                → daftar plugin + mode + jumlah tool aktif
// /plugin list           → sama dengan di atas
// /plugin reload         → muat ulang semua plugin dari folder
// /plugin enable <nama>  → aktifkan plugin
// /plugin disable <nama> → matikan plugin
// /plugin mode [minimal|standard|full] → lihat / ganti preset mode tool
// /plugin path           → folder plugin
//
// Written by K'

import { print, printBlock } from '../ui.js';
import {
  listPlugins,
  loadPlugins,
  ensurePluginsLoaded,
  setPluginEnabled,
  pluginsDir,
  setToolModePersisted,
} from '../core/plugins.ts';
import { listTools, listAllTools, getToolMode, type ToolMode } from '../core/tool-registry.ts';

const USAGE = [
  '/plugin                     → daftar plugin + mode',
  '/plugin reload              → muat ulang semua plugin',
  '/plugin enable <nama>      → aktifkan plugin',
  '/plugin disable <nama>     → matikan plugin',
  '/plugin mode [minimal|standard|full] → lihat / ganti preset mode tool',
  '/plugin path                → folder plugin (~/.kian_data/plugins)',
].join('\n');

export async function handlePlugin(arg?: string): Promise<void> {
  const raw = String(arg ?? '').trim();
  const parts = raw.split(/\s+/).filter(Boolean);
  const cmd = (parts[0] || 'list').toLowerCase();
  const name = parts.slice(1).join(' ').trim();

  if (cmd === 'list' || cmd === 'ls') {
    await ensurePluginsLoaded();
    const plugins = listPlugins();
    print('plugin', `${plugins.length} plugin | mode: ${getToolMode()} | ${listTools().length}/${listAllTools().length} tool aktif`);
    if (!plugins.length) {
      printBlock(`(belum ada plugin — taruh file .mjs di ${pluginsDir()})`);
    } else {
      for (const p of plugins) {
        const status = p.error ? 'ERROR' : p.enabled ? 'on' : 'off';
        printBlock(`[${status}] ${p.name}${p.summary ? ' — ' + p.summary : ''}${p.error ? ' — ' + p.error : ''}`);
      }
    }
    return;
  }

  if (cmd === 'reload') {
    const r = await loadPlugins();
    print('plugin', `reload: ${r.loaded.length} aktif, ${r.disabled.length} disabled, ${r.errors.length} error`);
    for (const e of r.errors) printBlock(`ERROR ${e.file}: ${e.error}`);
    return;
  }

  if (cmd === 'enable' || cmd === 'disable') {
    if (!name) {
      print('warn', `Pakai: /plugin ${cmd} <nama>`);
      return;
    }
    await ensurePluginsLoaded();
    const res = await setPluginEnabled(name, cmd === 'enable');
    if (!res.ok) {
      print('warn', res.error || `plugin "${name}" ga ada`);
      return;
    }
    print('plugin', `${name} ${cmd === 'enable' ? 'diaktifkan' : 'dimatikan'} (${listTools().length} action aktif)`);
    return;
  }

  if (cmd === 'mode') {
    if (!name) {
      print('info', `mode sekarang: ${getToolMode()} (pilihan: minimal | standard | full)`);
      printBlock('minimal = core saja (read/write/edit/bash/list_dir/glob/grep/todo/ask_user/chat/done)\nstandard = semua tool bawaan (tanpa plugin)\nfull = semua termasuk plugin (default)');
      return;
    }
    if (name !== 'minimal' && name !== 'standard' && name !== 'full') {
      print('warn', `Mode invalid: "${name}" — pilih minimal | standard | full`);
      return;
    }
    const m = setToolModePersisted(name as ToolMode);
    print('plugin', `mode tool → ${m} (${listTools().length}/${listAllTools().length} tool aktif)`);
    return;
  }

  if (cmd === 'path') {
    print('plugin', pluginsDir());
    return;
  }

  print('warn', `Subcommand ga dikenal: "${cmd}"`);
  printBlock(USAGE);
}
