// src/core/memory-reflect.ts — Auto-reflect setelah task selesai (M73, WS-1).
//
// Setelah task selesai, agent nulis NOTE episode yang merangkum:
//   - apa task-nya
//   - langkah-langkah yang diambil (dari history)
//   - hasil / rangkuman
//
// DETERMINISTIK (tanpa LLM call) — biaya nol, dan bisa jalan di device
//Lemah. Note bertipe 'episode' → otomatis MELELURH (decay) kalau ga
//accessed lagi. Jadi ini bukan "jawaban final" tapi jejak:
// yang penting (keputusan) agent simpan via ACTION: remember (tipe fact).
//
// Written by K'

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMemoryDb, notesDir } from './memory-graph.ts';
import { reflect } from './memory-evolve.ts';

export interface ReflectInput {
  instruction: string;
  summary?: string;
  /** Langkah-langkah task (action + target ringkas). */
  steps?: Array<{ action: string; target?: string; ok?: boolean }>;
  task_id?: string | null;
}

/** Folder data. */
function dataDir(): string {
  const home = process.env.HOME || os.homedir();
  return path.join(home, '.kian_data');
}

/**
 * Tulis note episode untuk task yang selesai. Best-effort: error apa pun
 * TIDAK boleh menggagalkan task (memory itu sidecar).
 */
export function autoReflect(input: ReflectInput): void {
  try {
    const dir = dataDir();
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const db = openMemoryDb(path.join(dir, 'memory.db'));
    const notes = notesDir(dir);
    if (!fs.existsSync(notes)) fs.mkdirSync(notes, { recursive: true });

    const steps = (input.steps ?? []).slice(0, 12);
    const stepLines = steps.map(
      (s) => `- ${s.action}${s.target ? ` → ${s.target}` : ''}${s.ok === false ? ' (gagal)' : ''}`
    );
    const content = [
      `Task: ${input.instruction}`,
      '',
      steps.length ? 'Langkah:' : 'Tanpa langkah tercatat.',
      ...stepLines,
      '',
      input.summary ? `Hasil: ${input.summary}` : '',
    ]
      .filter(Boolean)
      .join('\n')
      .trim();

    // ID: hash dari instruction + summary → task yang sama ga bikin note
    // gaduhan; task yang beda (waktu beda) = note baru.
    const id = `ep-${stableHash(`${input.instruction}::${input.summary ?? ''}`)}`;

    reflect(db, notes, {
      id,
      title: input.instruction.slice(0, 80),
      content,
      type: 'episode',
      keywords: keywordsOf(input.instruction),
      context: 'task',
      tags: ['episode'],
      task_id: input.task_id ?? null,
    });
  } catch {
    // best-effort — memory sidecar ga pernah ngegagalkan task
  }
}

/** Kata kunci dari instruksi (deterministik, tanpa LLM). */
function keywordsOf(text: string): string[] {
  const stop = new Set([
    'yang', 'dan', 'atau', 'untuk', 'dengan', 'pada', 'dari', 'ke', 'di',
    'itu', 'ini', 'apa', 'agar', 'supaya', 'bikin', 'buat', 'the', 'a', 'an',
    'is', 'to', 'of', 'and', 'in', 'on', 'for', 'with',
  ]);
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !stop.has(w));
  return [...new Set(words)].slice(0, 6);
}

/** Hash stabil (FNV-1a 64-bit, hex) — deterministik lintas platform. */
function stableHash(s: string): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < s.length; i++) {
    h = (h ^ BigInt(s.charCodeAt(i))) & mask;
    h = (h * prime) & mask;
  }
  return h.toString(16).padStart(16, '0').slice(0, 12);
}
