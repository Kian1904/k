// src/config-store.ts — baca/tulis config.yaml (M70, WS-4 T2).
//
// Filosofi:
//  - .env = SECRET saja (API keys, token). Tidak pernah ke-commit.
//  - config.yaml = semua keputusan non-secret (routing, models, mcp, dll).
//    KE-COMMIT, jadi routing ke-versioning.
//
// Parser: mini YAML subset — nested dict, list of strings, string/number/bool,
// komentar `#`. GA full YAML spec (ga ada anchors/multi-line strings/flow).
// Cukup untuk struktur config ini, dan zero-dependency.
//
// Format yang didukung:
//   routing:
//     primary: nvidia
//     cascade:
//       - nvidia
//       - xkiro
//   models:
//     xkiro: deepseek-v4-pro
//
// Written by K'

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Prioritas file config (M74 — config.yaml ga lagi di-commit karena bisa
// berisi data pribadi user: model, routing, vault path):
//   1. config.local.yaml  → config LOKAL user (gitignored, isi sebenarnya)
//   2. config.yaml        → template/repo (default, ke-commit)
// Kalau keduanya ada, local menang per-key.
export const CONFIG_LOCAL_PATH = process.env.KIAN_CONFIG_LOCAL
  ? path.resolve(process.env.KIAN_CONFIG_LOCAL)
  : path.join(__dirname, '..', 'config.local.yaml');
const CONFIG_PATH = path.join(__dirname, '..', 'config.yaml');
const CONFIG_TEMPLATE_PATH = path.join(__dirname, '..', 'config.template.yaml');
// Urutan merge: template (default) → config.yaml → config.local.yaml.
// Yang belakangan MENANG per-key.
const CONFIG_PATHS = [CONFIG_TEMPLATE_PATH, CONFIG_PATH, CONFIG_LOCAL_PATH];

export type YamlValue = string | number | boolean | YamlValue[] | { [k: string]: YamlValue };

/** Parse mini-YAML jadi object. Throw dengan pesan jelas kalau struktur aneh. */
export function parseMiniYaml(text: string): Record<string, YamlValue> {
  const root: Record<string, YamlValue> = {};
  // stack of {indent, obj}
  const stack: Array<{ indent: number; obj: Record<string, YamlValue> }> = [
    { indent: -1, obj: root },
  ];
  // pending list: kalau baris terakhir adalah "key:" tanpa nilai → jadi list
  let pendingListKey: { indent: number; key: string; parent: Record<string, YamlValue> } | null = null;

  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    // buang komentar full-line & inline (simple: # yang di depan line, atau " #")
    const hashIdx = findCommentStart(raw);
    const line = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
    if (!line.trim()) {
      continue;
    }
    const indent = line.length - line.trimStart().length;
    const content = line.trim();

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
      if (pendingListKey && indent <= pendingListKey.indent) pendingListKey = null;
    }

    if (content.startsWith('- ')) {
      // list item — butuh pendingListKey
      if (!pendingListKey) {
        throw new Error(`config.yaml baris ${i + 1}: list item tanpa key sebelumnya ("${content}")`);
      }
      const val = coerce(content.slice(2).trim());
      const parent = pendingListKey.parent as Record<string, YamlValue[]>;
      const arr = parent[pendingListKey.key] as YamlValue[] ?? [];
      arr.push(val);
      parent[pendingListKey.key] = arr;
      continue;
    }

    const colon = content.indexOf(':');
    if (colon === -1) {
      throw new Error(`config.yaml baris ${i + 1}: bukan "key: value" dan bukan list item ("${content}")`);
    }
    const key = content.slice(0, colon).trim();
    const valuePart = content.slice(colon + 1).trim();
    const parent = stack[stack.length - 1].obj;

    if (valuePart === '') {
      // Nested block ATAU list — peek baris berikutnya yang non-komentar:
      // kalau dimulai "- " → array, kalau "key:" → dict.
      const next = nextContentLine(lines, i + 1);
      const isList = next !== null && next.trim().startsWith('- ');
      if (isList) {
        parent[key] = [];
        pendingListKey = { indent, key, parent };
      } else {
        const child: Record<string, YamlValue> = {};
        parent[key] = child;
        stack.push({ indent, obj: child });
        pendingListKey = null;
      }
    } else {
      parent[key] = coerce(valuePart);
      pendingListKey = null;
    }
  }
  return root;
}

/** Cari baris berikutnya yang berisi konten (skip kosong & komentar). */
function nextContentLine(lines: string[], from: number): string | null {
  for (let i = from; i < lines.length; i++) {
    const h = findCommentStart(lines[i]);
    const l = (h >= 0 ? lines[i].slice(0, h) : lines[i]).trim();
    if (l) return l;
  }
  return null;
}

/** Temukan posisi # yang beneran komentar (bukan di dalam tanda kutip — subset: cukup # di awal atau setelah spasi). */
function findCommentStart(line: string): number {
  const inQuote = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '#') {
      if (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t') return i;
    }
  }
  void inQuote;
  return -1;
}

function coerce(s: string): YamlValue {
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  return s;
}

/** Serialize object jadi mini-YAML (untuk /model persist). */
export function stringifyMiniYaml(obj: Record<string, YamlValue>): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    emit(k, v, 0, out);
  }
  return out.join('\n') + '\n';
}

function emit(key: string, v: YamlValue, indent: number, out: string[]) {
  const pad = '  '.repeat(indent);
  if (Array.isArray(v)) {
    out.push(`${pad}${key}:`);
    for (const item of v) out.push(`${pad}  - ${String(item)}`);
  } else if (typeof v === 'object' && v !== null) {
    out.push(`${pad}${key}:`);
    for (const [k2, v2] of Object.entries(v)) emit(k2, v2, indent + 1, out);
  } else {
    out.push(`${pad}${key}: ${String(v)}`);
  }
}

export interface RoutingConfig {
  primary?: string;
  cascade?: string[];
  models?: Record<string, string>;
  raw: Record<string, YamlValue>;
}

/** Baca config.yaml dari root repo. File tidak ada → null (caller pakai default). */
export function readRoutingConfig(configPath?: string): RoutingConfig | null {
  const paths = configPath ? [configPath] : CONFIG_PATHS;
  let merged: Record<string, YamlValue> = {};
  let found = false;
  for (const p of paths) {
    if (!fs.existsSync(p)) continue;
    try {
      // File yang diproses LEBIH LATE menimpa (spread di belakang) —
      // jadi urutan CONFIG_PATHS = prioritas rendah → tinggi.
      merged = { ...merged, ...parseMiniYaml(fs.readFileSync(p, 'utf8')) };
      found = true;
    } catch { /* skip file rusak */ }
  }
  if (!found) return null;
  const routing = merged.routing as Record<string, YamlValue> | undefined;
  const models = merged.models as Record<string, string> | undefined;
  return {
    primary: typeof routing?.primary === 'string' ? routing.primary : undefined,
    cascade: Array.isArray(routing?.cascade) ? (routing.cascade as string[]) : undefined,
    models: models && typeof models === 'object' ? models : undefined,
    raw: merged,
  };
}

/** Tulis/patch config.yaml. Merge ke file yang ada (atau buat baru). */
export function writeRoutingConfig(patch: { primary?: string; cascade?: string[]; models?: Record<string, string> }, configPath = CONFIG_LOCAL_PATH): void {
  let current: Record<string, YamlValue> = {};
  if (fs.existsSync(configPath)) {
    try {
      current = parseMiniYaml(fs.readFileSync(configPath, 'utf8'));
    } catch { /* file rusak → mulai baru */ }
  }
  const routing = (current.routing as Record<string, YamlValue> | undefined) ?? {};
  if (patch.primary !== undefined) routing.primary = patch.primary;
  if (patch.cascade !== undefined) routing.cascade = patch.cascade;
  if (patch.models !== undefined) {
    const models = (current.models as Record<string, YamlValue> | undefined) ?? {};
    Object.assign(models, patch.models);
    current.models = models;
  }
  if (patch.primary !== undefined || patch.cascade !== undefined) current.routing = routing;
  fs.writeFileSync(configPath, stringifyMiniYaml(current), 'utf8');
}
