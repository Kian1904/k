// src/core/memory-sync.ts — Bundle export/import untuk sync note (M76, WS-1).
//
// Konsep: FILE .md = sumber kebenaran yang portable; SQLite = index yang
// bisa dibangun ulang. Jadi "sync antar device" = tukar file .md, bukan db.
//
// Bentuk bundle: satu file JSON (bukan zip — biar dependency-free &
// human-inspectable):
//   { version, created_at, source, notes: [ { file, frontmatter, body } ] }
//
// Alur pemakaian:
//   - Cloud (atau device A): `kian memory export > bundle.json`
//   - Device B: `kian memory import bundle.json` → file .md ditulis ke vault
//     lokalnya, lalu index di-rebuild dari file.
//   - Setelah evolve di cloud: export lagi → device B import → reindex.
//
// Written by K'

import fs from 'node:fs';
import path from 'node:path';
import { localNotesDir, vaultNotesDir, ensureDir } from './memory-paths.ts';

export interface BundleNote {
  /** Nama file relatif (biasanya <id>.md). */
  file: string;
  /** Isi file mentah (frontmatter + body). */
  content: string;
}

export interface Bundle {
  version: 1;
  created_at: string;
  source?: string;
  notes: BundleNote[];
}

/** Semua folder note yang aktif (vault + lokal). */
export function activeNoteDirs(): string[] {
  const dirs: string[] = [];
  const vault = vaultNotesDir();
  if (vault) dirs.push(vault);
  dirs.push(localNotesDir());
  return dirs;
}

/**
 * Export semua note jadi bundle JSON.
 * Note lokal (ber-secret) TIDAK ikut — bundle biasanya dikirim ke device
 * lain / cloud, dan secret ga bolehastres di sana.
 */
export function exportNotes(opts: { includeLocal?: boolean } = {}): Bundle {
  const dirs: string[] = [];
  const vault = vaultNotesDir();
  if (vault) dirs.push(vault);
  if (opts.includeLocal) dirs.push(localNotesDir());

  const notes: BundleNote[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.md')) continue;
      if (seen.has(file)) continue;
      seen.add(file);
      notes.push({
        file,
        content: fs.readFileSync(path.join(dir, file), 'utf8'),
      });
    }
  }
  return {
    version: 1,
    created_at: new Date().toISOString(),
    source: 'k',
    notes,
  };
}

/** Bundle → string JSON (indented, biar human-bisa-baca). */
export function serializeBundle(bundle: Bundle): string {
  return JSON.stringify(bundle, null, 2);
}

/** Parse bundle dari string; throw kalau bukan bundle valid. */
export function parseBundle(raw: string): Bundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`bundle bukan JSON valid: ${e instanceof Error ? e.message : e}`);
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('bundle harus object');
  const b = parsed as Partial<Bundle>;
  if (!Array.isArray(b.notes)) throw new Error('bundle harus punya array "notes"');
  const notes: BundleNote[] = [];
  for (const n of b.notes) {
    if (!n || typeof n !== 'object') continue;
    const note = n as Partial<BundleNote>;
    if (typeof note.file !== 'string' || typeof note.content !== 'string') continue;
    // Safety: nama file ga boleh keluar folder (path traversal).
    const safe = path.basename(note.file);
    if (!safe.endsWith('.md')) continue;
    notes.push({ file: safe, content: note.content });
  }
  return { version: 1, created_at: b.created_at ?? new Date().toISOString(), source: b.source, notes };
}

/**
 * Import bundle → tulis file .md ke folder tujuan (default vault).
 * Return jumlah file yang ditulis. File yang sudah ada TIDAK ditimpa
 * kalau kontennya sama (idempoten).
 */
export function importNotes(
  bundle: Bundle,
  targetDir?: string,
): { written: number; skipped: number } {
  const dir = targetDir ?? vaultNotesDir() ?? localNotesDir();
  ensureDir(dir);
  let written = 0;
  let skipped = 0;
  for (const note of bundle.notes) {
    const full = path.join(dir, note.file);
    if (fs.existsSync(full)) {
      const existing = fs.readFileSync(full, 'utf8');
      if (existing === note.content) {
        skipped++;
        continue;
      }
    }
    fs.writeFileSync(full, note.content, 'utf8');
    written++;
  }
  return { written, skipped };
}

/**
 * Bandingkan dua bundle → note yang beda (untuk deteksi perubahan saat sync).
 */
export function diffBundles(a: Bundle, b: Bundle): { added: string[]; changed: string[]; removed: string[] } {
  const ma = new Map(a.notes.map((n) => [n.file, n.content]));
  const mb = new Map(b.notes.map((n) => [n.file, n.content]));
  const added: string[] = [];
  const changed: string[] = [];
  const removed: string[] = [];
  for (const [file, content] of mb) {
    if (!ma.has(file)) added.push(file);
    else if (ma.get(file) !== content) changed.push(file);
  }
  for (const file of ma.keys()) {
    if (!mb.has(file)) removed.push(file);
  }
  return { added, changed, removed };
}
