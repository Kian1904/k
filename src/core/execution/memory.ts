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
import { linkNotes, openMemoryDb, resolveUpdates } from '../memory-graph.ts';
import { reflect } from '../memory-evolve.ts';
import { ensureDir, localDataDir, localNotesDir } from '../memory-paths.ts';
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

/**
 * Tulis keputusan ke memory graph. Best-effort: kalau graph gagal (mis.
 * db belum ada), remember tetap sukses — jangan gagalkan task cuma karena
 * memory sidecar.
 */
function writeToGraph(key: string, value: string, context: string | undefined): void {
  try {
    const dir = localDataDir();
    ensureDir(dir);
    const db = openMemoryDb(path.join(dir, 'memory.db'));
    const notes = localNotesDir();
    ensureDir(notes);

    // ID note = slug key + hash value: keputusan berbeda punya note terpisah,
    // keputusan yang identik guyubin ke note yang sama.
    const slug = key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
    const id = `${slug}-${hash(value)}`;

    // Note dengan key sama tapi value BERBEDA = update (supersede).
    // Ambil SEMUA latest untuk key ini — loop remember bisa ninggalin
    // beberapa note latest sekaligus untuk fakta yang sama.
    const existing = db
      .prepare('SELECT id FROM memory_notes WHERE title = ? AND is_latest = 1')
      .all(key) as Array<{ id?: string }>;
    const oldIds = existing.map((r) => r.id).filter((x): x is string => Boolean(x) && x !== id);
    const isUpdate = oldIds.length > 0;

    // Remember identik (key + value sama persis, sudah latest): ga ada
    // yang berubah. Tanpa ini, loop remember mengantri evolve berkali-kali
    // untuk fakta yang sama.
    if (!isUpdate && existing.some((r) => r.id === id)) return;

    reflect(db, notes, {
      id,
      title: key,
      content: value,
      type: 'fact',
      keywords: [slug].filter(Boolean),
      context: context ?? '',
      tags: isUpdate ? [] : ['decision'],
    });

    // Supersede LANGSUNG, jangan tunggu evolve pass. Evolve itu batch saat
    // idle — recall berikutnya bisa datang sebelum evolve jalan, dan saat
    // itu note lama + koreksi sama-sama is_latest=1, jadi model bisa milih
    // nilai lama (regresi live 2026-12-21: koreksi warna favorit kalah).
    // Key sama = sinyal update yang pasti, ga butuh analyzer buat mutusin.
    // Evolve tetap jalan untuk link 'relates'/'extends' antar-fakta beda.
    // NOTE LAMA TIDAK ditulis ulang — isinya tetap utuh sebagai sejarah
    // (is_latest=0 + superseded_by).
    for (const oldId of oldIds) {
      resolveUpdates(db, id, oldId);
      linkNotes(db, id, oldId, 'updates', 1);
    }
    // Upsert ga ngereset is_latest saat note lama yang pernah ke-supersede
    // di-remember lagi — pastikan nilai yang barusan ditulis yang latest.
    db.prepare('UPDATE memory_notes SET is_latest = 1, superseded_by = NULL WHERE id = ?').run(id);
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
