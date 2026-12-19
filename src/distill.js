// src/distill.js — M81: context compaction percakapan (distill v2).
//
// Sebelumnya 28 baris, 4 masalah:
//   1. digest baca `r.task` (kolomnya `content`) → "task: undefined" semua baris.
//   2. Digest ga dipotong → 100 baris konten besar = prompt raksasa (bisa lewat
//      context window + makan token).
//   3. Cuma 1 ronde: kalau conversations 500, cuma 100 dihapus → masih > threshold.
//   4. Kalau askFn balik kosong → baris dihapus padahal ringkasan ga ada (data hilang).
//
// Sekarang: digest pakai `content` + role + action + reasoning (dipotong per
// baris), total digest dibatasi, loop beberapa ronde sampai di bawah threshold,
// dan baris TIDAK dihapus kalau ringkasan gagal/kosong.

import { print } from './ui.js';

const DISTILL_THRESHOLD = 200;   // trigger kalau conversations > ini
const DISTILL_BATCH = 100;        // baris tertua yang diambil per ronde
const DISTILL_MAX_ROUNDS = 5;     // batas ronde per panggilan
const DIGEST_ROW_CHARS = 200;     // batas konten per baris di digest
const DIGEST_MAX_CHARS = 12000;   // batas total digest (≈3k token)

/** Potong string jadi 1 baris, maksimal `max` karakter. */
function oneLine(text, max = DIGEST_ROW_CHARS) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/**
 * Bangun digest dari baris-baris conversations. Diekspor buat test.
 * @param {Array} rows
 * @returns {string}
 */
export function buildDigest(rows) {
  const lines = [];
  let total = 0;
  for (const r of rows) {
    const line =
      `role: ${r.role ?? '?'} | content: ${oneLine(r.content)}` +
      ` | action: ${r.action_type ?? '-'}` +
      ` | reasoning: ${r.reasoning ? oneLine(r.reasoning, 120) : '-'}` +
      ` | approved: ${r.approved ?? '-'}`;
    if (total + line.length + 1 > DIGEST_MAX_CHARS) break;
    lines.push(line);
    total += line.length + 1;
  }
  return lines.join('\n');
}

export async function distillIfNeeded(askFn) {
  const { countConversations, getOldConversations,
          deleteConversationsByIds, saveLearningSummary } = await import('./db.ts');

  let total = countConversations();
  if (total <= DISTILL_THRESHOLD) return { rounds: 0, distilled: 0, remaining: total };

  print('distill', `${total} baris di conversations — mulai distilasi...`);

  const systemPrompt = `Kamu diminta merangkum pola dari log langkah agent. Buat ringkasan singkat dalam 3-7 kalimat: pola task yang sering muncul, jenis error yang sering terjadi, dan keputusan yang konsisten dibuat. Jangan sebut nama file spesifik — fokus ke pola umum.`;

  let rounds = 0;
  let distilled = 0;

  while (total > DISTILL_THRESHOLD && rounds < DISTILL_MAX_ROUNDS) {
    const rows = getOldConversations(DISTILL_BATCH);
    if (rows.length === 0) break;
    const ids = rows.map(r => r.id);
    const digest = buildDigest(rows);

    const userPrompt = `Log langkah agent (${rows.length} baris):\n${digest}\n\nRingkas pola dari log ini.`;

    // Gagal → jangan hapus baris. Error dilempar ke caller (repl print "Dilewati").
    const summary = await askFn(systemPrompt, userPrompt);
    if (!summary || !String(summary).trim()) {
      print('distill', 'Ringkasan kosong — baris tidak dihapus.');
      break;
    }

    saveLearningSummary({ summary: String(summary).trim(), sourceIds: ids });
    deleteConversationsByIds(ids);

    distilled += rows.length;
    rounds++;
    total = countConversations();
  }

  print('distill', `Selesai — ${distilled} baris diringkas dan dihapus.`);
  return { rounds, distilled, remaining: total };
}
