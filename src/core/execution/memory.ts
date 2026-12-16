// Written by K'
// Core execution boundary for memory (remember) actions.
//
// M73 (WS-1): `remember` sekarang DUAL write:
//   1. agent_decisions (tabel lama — tetap, backward compatible)
//   2. memory_notes + antrian EVOLVE (memory graph baru — "link-it, grow")
//
// Jadi keputusan agent bukan cuma baris DB: dia jadi note .md yang bisa
// dibaca user di Obsidian, dan nantik di-link ke note lain + di-evolve.
import { saveDecision } from '../../db.ts';
import { openMemoryDb, notesDir } from '../memory-graph.ts';
import { reflect } from '../memory-evolve.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ExecuteRememberDeps {
  saveDecision?: (input: { key: string; value: string; context?: string }) => unknown;
  /** Test injection: proses graph (default: tulis note + antri evolve). */
  toGraph?: (key: string, value: string, context: string | undefined) => void;
}

export interface RememberResult {
  key: string;
  value: string;
}

/** Folder data (tempat note .md + db memory graph). */
function dataDir(): string {
  const home = process.env.HOME || os.homedir();
  return path.join(home, '.kian_data');
}

/**
 * Tulis keputusan ke memory graph. Best-effort: kalau graph gagal (mis.
 * db belum ada), remember tetap sukses — jangan gagalkan task cuma karena
 * memory sidecar.
 */
function writeToGraph(key: string, value: string, context: string | undefined): void {
  try {
    const dir = dataDir();
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const db = openMemoryDb(path.join(dir, 'memory.db'));
    const notes = notesDir(dir);
    if (!fs.existsSync(notes)) fs.mkdirSync(notes, { recursive: true });

    // ID note = slug key + hash value: keputusan berbeda punya note terpisah,
    // keputusan yang identik guyubin ke note yang sama.
    const slug = key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
    const id = `${slug}-${hash(value)}`;

    // Note dengan key sama tapi value BERBEDA = update (supersede).
    const existing = db
      .prepare('SELECT id FROM memory_notes WHERE title = ? AND is_latest = 1 LIMIT 1')
      .get(key) as { id?: string } | undefined;
    const isUpdate = Boolean(existing?.id && existing.id !== id);

    reflect(db, notes, {
      id,
      title: key,
      content: value,
      type: 'fact',
      keywords: [slug].filter(Boolean),
      context: context ?? '',
      tags: isUpdate ? [] : ['decision'],
    });

    // NOTE LAMA TIDAK ditulis ulang — nilai lamanya harus tetap utuh supaya
    // "superseded" beneran berarti sejarah (is_latest=0 + superseded_by).
    // Evolve pass yang nentuin link 'updates'-nya (lihat detectConflicts).
  } catch {
    // best-effort: memory graph bukan syarat task sukses
  }
}

/**
 * Hash pendek (deterministik) untuk id note.
 *
 * PENTING: hash lama (h*31 + char, 32-bit, 6 char base36) COLLIDE buat string
 * yang differ cuma di karakter terakhir — "deploy pakai tag v1" dan
 * "...v2" dapet ID SAMA → note kedua menimpa note pertama (sejarah
 * hilang). Jadi: FNV-1a 64-bit + panjang string sebagai salt, 8 char.
 */
function hash(s: string): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < s.length; i++) {
    h = (h ^ BigInt(s.charCodeAt(i))) & mask;
    h = (h * prime) & mask;
  }
  // salt panjang → string beda panjangnya ga collide
  const len = (BigInt(s.length) * 0x9e3779b97f4a7c15n) & mask;
  const mixed = (h ^ len) & mask;
  return mixed.toString(36).slice(0, 8);
}

export function executeRemember(key: string, value: string, context: string | undefined, deps: ExecuteRememberDeps = {}): RememberResult {
  const save = deps.saveDecision || saveDecision;
  save({ key, value, context });
  const toGraph = deps.toGraph || writeToGraph;
  try {
    toGraph(key, value, context);
  } catch {
    // best-effort
  }
  return { key, value };
}
