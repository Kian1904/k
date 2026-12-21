// src/core/tool-registry.ts — Registry action agent (M83, WS-4 T2).
//
// Sebelum M83 daftar action DIHARDCODE di tiga tempat yang bisa beda sendiri:
//   - ACTION_FORMAT di src/prompts/system.js (format teks buat LLM)
//   - KNOWN_ACTIONS di src/agents.js (validasi config agent)
//   - regex parser di src/plan.ts (ACTION: ...)
// Nambah action = edit tiga tempat, gampang kelewat (contoh nyata: M71 nambah
// python/node ke action-format + parser + executor, tapi lupa KNOWN_ACTIONS →
// agent nolak pake python).
//
// M83: registry ini SATU-SATUNYA sumber nama action. ACTION_FORMAT di-build
// dari `format` tiap tool, KNOWN_ACTIONS dari toolNames(), regex parser dari
// actionPattern(). Daftar tool baru = registerTool() → ikut ke prompt.
//
// Written by K'

export type ToolGroup = 'file' | 'exec' | 'web' | 'memory' | 'agent' | 'meta' | 'plugin';

/** M92: preset mode — tool mana yang kasih ke model. */
export type ToolMode = 'minimal' | 'standard' | 'full';

export interface ToolDef {
  /** Nama action (yang ditulis LLM di `ACTION: <nama>`). */
  name: string;
  /** Satu baris — buat daftar /tools + dokumentasi. */
  summary: string;
  /** Blok format prompt (bagian dari ACTION_FORMAT). '' = format gabung tool lain. */
  format: string;
  group: ToolGroup;
}

// Urutan di array ini = urutan blok di ACTION_FORMAT (biar output prompt sama
// persis dengan sebelum refactor; jangan acak tanpa alasan).
const BUILTIN_TOOLS: ToolDef[] = [
  {
    name: 'edit',
    summary: 'Ganti isi file penuh (blok CONTENT_START..CONTENT_END)',
    group: 'file',
    format: `Format edit file:
REASONING: <alasan singkat>
ACTION: edit
TARGET: <nama file>
===CONTENT_START===
<isi LENGKAP file setelah diedit>
===CONTENT_END===`,
  },
  {
    name: 'write',
    summary: 'Bikin file baru (GAGAL kalau target sudah ada)',
    group: 'file',
    format: `Format buat file baru (GAGAL kalau target sudah ada):
REASONING: <alasan singkat>
ACTION: write
TARGET: <path file baru>
===CONTENT_START===
<isi lengkap file baru>
===CONTENT_END===`,
  },
  {
    name: 'append',
    summary: 'Tambah isi ke file yang sudah ada (baru harus ada)',
    group: 'file',
    format: `Format tambah isi file (tidak boleh membuat file baru):
REASONING: <alasan singkat>
ACTION: append
TARGET: <path file yang sudah ada>
===CONTENT_START===
<teks yang ditambahkan>
===CONTENT_END===`,
  },
  {
    name: 'mkdir',
    summary: 'Bikin direktori kosong',
    group: 'file',
    format: `Format buat direktori kosong:
REASONING: <alasan singkat>
ACTION: mkdir
TARGET: <path direktori baru>`,
  },
  {
    name: 'bash',
    summary: 'Jalanin satu command shell (approval di mode safe)',
    group: 'exec',
    format: `Format jalanin command:
REASONING: <alasan singkat>
ACTION: bash
COMMAND: <satu baris shell command>`,
  },
  {
    name: 'python',
    summary: 'Jalanin kode Python via stdin (hasil wajib di-print)',
    group: 'exec',
    format: `Format jalankan kode Python (M71 — buat hitung/olah data, JANGAN pake bash buat ini):
REASONING: <alasan singkat>
ACTION: python
CODE: |
  <kode python; hasil WAJIB di-print supaya jadi output langkah>`,
  },
  {
    name: 'node',
    summary: 'Jalanin kode Node.js via stdin (kalau Python ga cocok)',
    group: 'exec',
    format: `Format jalankan kode Node.js (M71 — kalau Python ga cocok):
REASONING: <alasan singkat>
ACTION: node
CODE: |
  <kode JS; hasil WAJIB di-print supaya jadi output langkah>`,
  },
  {
    name: 'read',
    summary: 'Baca isi file (opsional OFFSET/LIMIT)',
    group: 'file',
    format: `Format baca isi file:
REASONING: <alasan singkat>
ACTION: read
TARGET: <path file yang mau dibaca>
OFFSET: <opsional, baris awal 1-indexed, default 1>
LIMIT: <opsional, jumlah baris, default 400, maks 5000>

Kalau hasil read berakhir dengan "[...ADA N BARIS LAGI]", file itu kepotong.
Lanjutkan dengan read yang sama + set OFFSET ke baris lanjutan yang disebut.
JANGAN ngaku file udah kebaca penuh kalau masih ada baris tersisa.`,
  },
  {
    name: 'delete',
    summary: 'Hapus file — cuma kalau user minta eksplisit',
    group: 'file',
    format: `Format hapus file:
REASONING: <alasan singkat>
ACTION: delete
TARGET: <path file yang mau dihapus>

PAKAI INI CUMA KALAU USER EKSPLISIT MINTA HAPUS. Jangan pernah hapus file
"sekalian" tanpa diminta. Direktori yang gak kosong akan DITOLAK otomatis —
kalau user memang mau hapus rekursif, pakai ACTION: bash dan biarkan approval
yang mutusin.`,
  },
  {
    name: 'rename',
    summary: 'Ganti nama file (TARGET → DEST)',
    group: 'file',
    format: `Format pindah / ganti nama file:
REASONING: <alasan singkat>
ACTION: rename
TARGET: <path asal>
DEST: <path tujuan>

(ACTION: move sama formatnya — bedanya cuma niat: rename = ganti nama,
move = pindah direktori. Gak ada file yang ditimpa: kalau DEST sudah ada,
operasi gagal.)`,
  },
  {
    name: 'move',
    summary: 'Pindah file ke direktori lain (format sama dengan rename)',
    group: 'file',
    format: '', // formatnya digabung di blok rename
  },
  {
    name: 'list_dir',
    summary: 'List isi direktori',
    group: 'file',
    format: `Format list isi direktori:
REASONING: <alasan singkat>
ACTION: list_dir
TARGET: <path direktori, atau . untuk current directory>`,
  },
  {
    name: 'glob',
    summary: 'Cari file berdasarkan pola nama/path (contoh **/*.ts)',
    group: 'file',
    format: `Format glob (cari file berdasar pola nama — gak buka isi):
REASONING: <alasan singkat>
ACTION: glob
PATTERN: <pola glob, contoh: **/*.ts atau src/**/*.js>
PATH: <opsional: direktori awal, default .>`,
  },
  {
    name: 'grep',
    summary: 'Cari teks/regex di dalam file (hasil: file:baris: teks)',
    group: 'file',
    format: `Format grep (cari teks atau regex di dalam file):
REASONING: <alasan singkat>
ACTION: grep
PATTERN: <teks atau regex yang dicari; case-sensitive>
PATH: <opsional: file atau direktori, default .>
INCLUDE: <opsional: filter file, contoh: *.ts>`,
  },
  {
    name: 'gh',
    summary: 'GitHub CLI: auth_status | user | repo_list | issue_list | pr_list | issue_create | pr_create',
    group: 'exec',
    format: `Format GitHub CLI (gh):
REASONING: <alasan singkat>
ACTION: gh
SUB: <auth_status | user | repo_list | issue_list | pr_list | issue_create | pr_create>
TARGET: <opsional: owner/repo ATAU nomor issue/PR; kosongkan buat repo ini>
TITLE: <opsional, wajib utk issue_create / pr_create>
BODY: <opsional, isi issue/PR>

Baca (read-only): auth_status, user, repo_list, issue_list, pr_list.
Nulis (issue_create, pr_create) minta approval dulu.

Aturan:
- repo_list TIDAK pakai TARGET (semua repo milik akun lo, urut push terbaru).
- TARGET buat issue/PR WAJIB bentuk owner/repo (contoh Kian1904/k) — jangan isi username doang.
- Kalau data yang dibutuhkan sudah dapat, langsung ACTION: done + SUMMARY jawabannya.
  Jangan panggil gh yang sama berulang kali.`,
  },
  {
    name: 'done',
    summary: 'Selesai — wajib SUMMARY',
    group: 'meta',
    format: `Format selesai:
REASONING: <alasan singkat>
ACTION: done
SUMMARY: <ringkasan apa yang udah dicapai>`,
  },
  {
    name: 'remember',
    summary: 'Simpan keputusan ke memory (note permanen, M73)',
    group: 'memory',
    format: `Format simpan keputusan ke memory:
REASONING: <alasan singkat>
ACTION: remember
KEY: <identifier singkat snake_case, contoh: prefer_esm_import>
VALUE: <keputusan yang perlu diingat lintas sesi>

Catatan memory (M73): setiap ACTION remember jadi NOTE PERMANEN di memory
graph (file .md + index), dan note-nya nantik di-link ke note lain yang
serupa, di-update kalau waktunya berubah, dan episode basi otomatis meluruh.
Jadi pakai remember buat hal yang MEMANG berubah perilaku agent ke depan —
bukan buat log sementara.`,
  },
  {
    name: 'delegate',
    summary: 'Serahin task ke CLI agent eksternal (qwen|claude|agy)',
    group: 'agent',
    format: `Format delegate CLI agent eksternal (wajib approval KIANNNNN + sandbox):
REASONING: <alasan singkat>
ACTION: delegate
AGENT: <qwen|claude|agy>
TASK: <task lengkap untuk CLI agent>`,
  },
  {
    name: 'mcp_call',
    summary: 'Panggil MCP tool (hanya kalau tool tersedia)',
    group: 'agent',
    format: `Format call tool MCP (hanya kalau tools tersedia):
REASONING: <alasan singkat>
ACTION: mcp_call
TOOL: <nama tool dari daftar>
PARAMS: {"param1": "value1", "param2": "value2"}`,
  },
  {
    name: 'web_search',
    summary: 'Cari info terkini di web',
    group: 'web',
    format: `Format web search (kalau butuh info terkini/eksternal yang gak ada di history atau file lokal):
REASONING: <alasan singkat>
ACTION: web_search
QUERY: <query pencarian singkat, 2-6 kata>`,
  },
  {
    name: 'web_fetch',
    summary: 'Ambil isi halaman dari URL hasil web search',
    group: 'web',
    format: `Format web fetch (buka isi halaman dari URL hasil web search; pakai hanya kalau snippet tidak cukup):
REASONING: <alasan singkat>
ACTION: web_fetch
URL: <URL http/https dari hasil web_search>`,
  },
  {
    name: 'chat',
    summary: 'Balas chat langsung ke user tanpa step ceremony',
    group: 'meta',
    format: `Format chat (balasan singkat tanpa step ceremony, hanya untuk respons langsung ke user):
REASONING: <alasan singkat>
ACTION: chat
REPLY: <balasan kamu>`,
  },
  {
    name: 'todo',
    summary: 'Tulis checklist langkah kerja task ini (status [x] = selesai)',
    group: 'meta',
    format: `Format todo (checklist langkah kerja buat task ini; pakai [x] untuk yang sudah selesai):
REASONING: <alasan singkat>
ACTION: todo
ITEMS: |
  - <langkah 1>
  - <langkah 2>`,
  },
  {
    name: 'ask_user',
    summary: 'Tanya user kalau instruksi ambigu / butuh keputusan',
    group: 'meta',
    format: `Format ask_user (tanya user kalau instruksi ambigu atau butuh keputusan yang cuma user yang tahu):
REASONING: <alasan singkat>
ACTION: ask_user
QUESTION: <pertanyaan singkat dan jelas>
OPTIONS: <opsional: pilihan jawaban dipisah |>`,
  },
  {
    name: 'make_tool',
    summary: 'Buat tool + skill baru dari prosedur yang dipelajari di memory',
    group: 'meta',
    format: `Format make_tool (buat tool plugin + skill markdown dari prosedur yang dipelajari):
REASONING: <alasan>
ACTION: make_tool
NAME: <snake_case>
SUMMARY: <1 baris deskripsi>
DESCRIPTION: <deskripsi skill panjang>
CODE: |
  return { ok: true, output: ... };
`,
  },
];

const registry = new Map<string, ToolDef>();
for (const t of BUILTIN_TOOLS) registry.set(t.name, t);

/** Nama tool bawaan (sebelum plugin) — dipakai buat mode `standard`. */
const BUILTIN_NAMES = new Set(BUILTIN_TOOLS.map((t) => t.name));

// M92: preset mode. `minimal` = core file/exec + meta dasar; `standard` = semua
// bawaan (tanpa plugin); `full` = semua termasuk plugin (default, perilaku lama).
const MINIMAL_NAMES = new Set([
  'read', 'write', 'edit', 'bash', 'list_dir', 'glob', 'grep', 'todo', 'ask_user', 'chat', 'done',
]);

let toolMode: ToolMode = 'full';
let version = 0;

export function registryVersion(): number { return version; }

export function getToolMode(): ToolMode { return toolMode; }

export function setToolMode(mode: ToolMode): ToolMode {
  if (mode !== 'minimal' && mode !== 'standard' && mode !== 'full') {
    throw new Error(`setToolMode: mode invalid: "${mode}" (pilih minimal|standard|full)`);
  }
  if (mode !== toolMode) { toolMode = mode; version++; }
  return toolMode;
}

function isActive(name: string): boolean {
  if (toolMode === 'minimal') return MINIMAL_NAMES.has(name);
  if (toolMode === 'standard') return BUILTIN_NAMES.has(name);
  return true;
}

/** Header ACTION_FORMAT (sebelum blok format pertama). */
export const ACTION_FORMAT_HEADER =
  'Balas PERSIS salah satu format berikut, tanpa markdown fence, tanpa teks lain:';

/** Daftar tool AKTIF (sesuai mode; urutan = urutan blok prompt). */
export function listTools(): ToolDef[] {
  return [...registry.values()].filter((t) => isActive(t.name));
}

/** Semua tool terdaftar, tanpa filter mode (buat /plugin, dokumentasi). */
export function listAllTools(): ToolDef[] {
  return [...registry.values()];
}

/** Nama semua action aktif (termasuk `done`). */
export function toolNames(): string[] {
  return listTools().map((t) => t.name);
}

/** Ambil satu tool by nama (undefined kalau ga ada). */
export function getTool(name: string): ToolDef | undefined {
  return registry.get(String(name ?? '').trim());
}

/** Apakah nama ini tool bawaan (bukan plugin)? Dipakai loader plugin buat cek bentrok nama. */
export function isBuiltinTool(name: string): boolean {
  return BUILTIN_NAMES.has(String(name ?? '').trim());
}

/**
 * Daftarin tool baru — otomatis ikut buildActionFormat() + toolNames().
 * Catatan: parser (src/plan.ts) + executor (src/run-task.ts) tetap harus
 * kenal action-nya; registry cuma sumber nama + format prompt.
 */
export function registerTool(def: ToolDef): void {
  if (!def || typeof def !== 'object') throw new Error('registerTool: def harus object');
  const name = String(def.name ?? '').trim();
  if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`registerTool: nama action invalid: "${name}"`);
  registry.set(name, { ...def, name, summary: def.summary ?? '', format: def.format ?? '', group: def.group ?? 'meta' });
  version++;
}

/** Hapus tool dari registry (dipakai test / plugin unload). */
export function unregisterTool(name: string): boolean {
  const ok = registry.delete(String(name ?? '').trim());
  if (ok) version++;
  return ok;
}

/** Alternation regex dari semua nama action (yang panjang duluan). */
export function actionPattern(): string {
  return toolNames()
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
}

/** Susun ACTION_FORMAT dari registry: header + blok format tiap tool. */
export function buildActionFormat(): string {
  const blocks = listTools().map((t) => t.format).filter((f) => f && f.trim().length > 0);
  return `${ACTION_FORMAT_HEADER}\n\n${blocks.join('\n\n')}`;
}
