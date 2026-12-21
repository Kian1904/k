// src/core/task-memory.ts — Memory gabungan buat prompt task (M82).
//
// Sebelum M82 yang masuk prompt cuma `decisions` dari retrieveRelevant —
// `learning` yang ikut diambil dibuang, dan note memory graph M73 (hasil
// evolve/reflect) cuma kebaca lewat command `/memory`. Agent-nya sendiri
// ga pernah liat.
//
// Modul ini gabungin tiga sumber jadi array {key, value} — bentuk yang sama
// dengan yang dibaca plan.ts (`- [key]: value`).
//
// Written by K'

import fs from 'node:fs';
import path from 'node:path';
import { localDataDir } from './memory-paths.ts';
import { openMemoryDb, retrieveNotes } from './memory-graph.ts';

export interface TaskMemoryItem {
  key: string;
  value: string;
}

export interface LoadTaskMemoryOptions {
  /** Jumlah maks decisions+learning dari retrieval lama (default 5). */
  limit?: number;
  /** Jumlah maks note memory-graph (default 3). */
  noteLimit?: number;
  /** Override path DB memory graph (default: <data dir>/memory.db). */
  graphDbPath?: string | null;
}

/** Ratakan konten note jadi satu baris pendek. */
function oneLine(text: unknown, max = 240): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? flat.slice(0, max) + '...' : flat;
}

/**
 * Kumpulin memory relevan buat satu task:
 *  1. decisions (retrieveRelevant — TF-IDF + recency, M54)
 *  2. learning summaries (M54)
 *  3. note memory graph (M73 — hasil remember/evolve)
 *
 * Nggak pernah throw: kalau semua sumber gagal hasilnya [], caller masih
 * punya fallback getRecentDecisions.
 */
export async function loadTaskMemory(instruction: string, opts: LoadTaskMemoryOptions = {}): Promise<TaskMemoryItem[]> {
  const limit = opts.limit ?? 5;
  const noteLimit = opts.noteLimit ?? 3;
  const items: TaskMemoryItem[] = [];
  const seen = new Set<string>();

  const push = (key: unknown, value: unknown) => {
    const k = String(key ?? '').trim();
    const v = String(value ?? '').trim();
    if (!k || !v) return;
    const sig = `${k}\u0000${v}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    items.push({ key: k, value: v });
  };

  try {
    const { retrieveRelevant } = await import('../memory-retrieval.js');
    const mem = await retrieveRelevant(instruction, { limit });
    for (const d of mem.decisions ?? []) push(d.key, d.value);
    for (const l of mem.learning ?? []) push('pelajaran', l.summary);
  } catch {
    // retrieval lama gagal → caller masih punya fallback getRecentDecisions
  }

  try {
    const dbPath = opts.graphDbPath ?? path.join(localDataDir(), 'memory.db');
    if (dbPath && fs.existsSync(dbPath)) {
      const db = openMemoryDb(dbPath);
      const notes = retrieveNotes(db, instruction, { limit: noteLimit });
      for (const n of notes) push(n.title, oneLine(n.content));
    }
  } catch {
    // memory graph opsional — jangan gagalkan task cuma karena ini
  }

  return items;
}

/** Key yang dianggap profil user — selalu di-inject, ga tergantung kemiripan query. */
const PROFILE_KEY_RE = /^(nama|namaku|panggilan|nama_user|user_profile|profil|profile|umur|usia|kota|alamat|pekerjaan|profesi|bahasa)$/i;

/**
 * M106: "hai, siapa aku?" ga punya kata "nama" → retrieval TF-IDF ga nemu
 * decision nama=Kian. Profil user di-inject selalu ke prompt casual.
 */
export async function loadProfileMemory(): Promise<TaskMemoryItem[]> {
  const out: TaskMemoryItem[] = [];
  try {
    const { getAllDecisions } = await import('../db.ts');
    for (const d of getAllDecisions() as Array<{ key?: string; value?: string }>) {
      const k = String(d?.key ?? '').trim();
      const v = String(d?.value ?? '').trim();
      if (!k || !v) continue;
      if (!PROFILE_KEY_RE.test(k)) continue;
      if (out.some((x) => x.key === k && x.value === v)) continue;
      out.push({ key: k, value: v });
    }
  } catch { /* best-effort — memory opsional */ }
  return out.slice(-8);
}
