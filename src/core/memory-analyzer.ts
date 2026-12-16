// src/core/memory-analyzer.ts — Analyzer LLM untuk evolve pass (M75, WS-1).
//
// Tanpa analyzer, evolve cuma bisa heuristics (keyword overlap). Dengan
// analyzer, LLM bisa:
//
//   1. NENTUKAN relasi yang tepat antara note baru dan kandidat:
//      relates (terkait) / extends (memperluas) / derives (menyimpulkan) /
//      updates (menggantikan).
//   2. NENENTUKAN kontradiksi: note lama yang digantikan oleh note baru.
//
// Format balasan: JSON ketat. Kalau JSON invalid / panggilan gagal →
// evolve tetap jalan dengan heuristics (graceful degradation).
//
// PENTING: 1 LLM call per BATCH (bukan per note) — ini yang bikin evolve
// murah. Semua note dalam satu batch dianalisis sekaligus.
//
// Written by K'

import type { MemoryNote } from './memory-graph.ts';
import type { LinkType } from './memory-graph.ts';

export interface AnalyzerResult {
  links: Array<{ toId: string; type: LinkType; strength?: number; why?: string }>;
  supersedes: string[];
}

/** Prompt analyzer — minta JSON ketat. */
function buildPrompt(note: MemoryNote, candidates: MemoryNote[]): string {
  const cand = candidates
    .map(
      (c) =>
        `- id=${c.id} | judul="${c.title}" | tipe=${c.type} | keywords=${c.keywords.join(',')} | isi="${c.content
          .slice(0, 220)
          .replace(/\n/g, ' ')}"`
    )
    .join('\n');

  return `Kamu analyzer memory untuk agent AI. Ada NOTE BARU dan daftar NOTE LAMA (kandidat).

NOTE BARU:
- id=${note.id}
- judul="${note.title}"
- tipe=${note.type}
- keywords=${note.keywords.join(',')}
- isi="${note.content.slice(0, 500).replace(/\n/g, ' ')}"

NOTE LAMA (kandidat):
${cand || '(tidak ada kandidat)'}

Tugasmu:
1. Untuk setiap note lama yang MASUK AKAL relate dengan note baru, tentukan relasi:
   - "relates"  :-topik serupa/terkait, keduanya valid
   - "extends"  : note baru MEMPERLUAS detail note lama, keduanya valid
   - "derives"  : note baru adalah KESIMPULAN dari note lama (implikasi)
   - "updates"  : note baru MENGGANTIKAN isi note lama (fakta berubah)
2. Tentukan note lama yang DIGANTIKAN oleh note baru (bisa 0..n). Hanya kalau
   isi keduanya soal hal yang sama dan note baru lebih benar/terbaru.
3. Jangan mengarang id. Hanya pakai id yang ada di daftar.

Balas HANYA JSON (tanpa teks lain, tanpa markdown fence):
{"links":[{"toId":"<id>","type":"relates|extends|derives|updates","strength":0.0-1.0,"why":"<maks 15 kata>"}],"supersedes":["<id>"]}`;
}

/**
 * Bikin analyzer dari provider LLM. Return null kalau LLM ga tersedia
 * ( caller lalu pakai heuristics).
 */
export function createLlmAnalyzer(
  ask: (sys: string, usr: string) => Promise<string>,
): (note: MemoryNote, candidates: MemoryNote[]) => Promise<AnalyzerResult> {
  return async (note, candidates) => {
    if (candidates.length === 0) return { links: [], supersedes: [] };
    const raw = await ask(
      'Kamu analyzer memory. Balas hanya JSON valid sesuai skema yang diminta. Tanpa markdown, tanpa penjelasan.',
      buildPrompt(note, candidates),
    );
    return parseAnalyzerResult(raw, candidates.map((c) => c.id));
  };
}

/** Parse balasan analyzer → hasil tervalidasi (id-nya harus dikenal). */
export function parseAnalyzerResult(raw: string, validIds: string[]): AnalyzerResult {
  const out: AnalyzerResult = { links: [], supersedes: [] };
  const json = extractJson(raw);
  if (!json) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== 'object') return out;
  const obj = parsed as { links?: unknown; supersedes?: unknown };

  const allowed = new Set(validIds);
  if (Array.isArray(obj.links)) {
    for (const l of obj.links) {
      if (!l || typeof l !== 'object') continue;
      const link = l as { toId?: unknown; type?: unknown; strength?: unknown };
      const toId = typeof link.toId === 'string' ? link.toId : '';
      if (!toId || !allowed.has(toId)) continue; // jangan percaya id karangan
      const type = normalizeType(link.type);
      if (!type) continue;
      const strength =
        typeof link.strength === 'number' && Number.isFinite(link.strength)
          ? Math.max(0, Math.min(1, link.strength))
          : 1;
      out.links.push({ toId, type, strength });
    }
  }
  if (Array.isArray(obj.supersedes)) {
    for (const s of obj.supersedes) {
      if (typeof s === 'string' && allowed.has(s)) out.supersedes.push(s);
    }
  }
  return out;
}

const LINK_TYPES: LinkType[] = ['relates', 'extends', 'derives', 'updates'];

function normalizeType(t: unknown): LinkType | null {
  if (typeof t !== 'string') return null;
  const lower = t.toLowerCase().trim();
  return LINK_TYPES.find((x) => x === lower) ?? null;
}

/** Ambil objek JSON pertama dari balasan (handling ```json fence + teks tambahan). */
export function extractJson(raw: string): string | null {
  if (!raw) return null;
  const text = String(raw).trim();
  // fence
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1].trim() : text;
  // objek pertama yang mulai dari { atau [
  const start = body.search(/[{[]/);
  if (start === -1) return null;
  const opener = body[start];
  const closer = opener === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (esc) { esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === opener) depth++;
    else if (ch === closer) {
      depth--;
      if (depth === 0) return body.slice(start, i + 1);
    }
  }
  return null;
}
