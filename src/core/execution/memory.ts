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

    // Note lama ikut ditulis ulang supaya nilainya ikut update (nanti
    // evolve pass yang tentukan link 'updates'-nya).
    if (isUpdate && existing?.id) {
      reflect(db, notes, {
        id: existing.id,
        title: key,
        content: value,
        type: 'fact',
        keywords: [slug].filter(Boolean),
        context: context ?? '',
        tags: [],
      });
    }
  } catch {
    // best-effort: memory graph bukan syarat task sukses
  }
}

/** Hash pendek (deterministik) untuk id note. */
function hash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return h.toString(36).slice(0, 6);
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
