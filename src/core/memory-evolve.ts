// src/core/memory-evolve.ts — Evolve pass (M73, WS-1).
//
// EVOLVE = fase DEPENDENT yang bikin memory "grow with u". Alurnya:
//
//   1. Agent selesai task → reflect pass nulis note MENTAHL (type, keywords,
//      context, tags) + antri di memory_queue.
//   2. EVOLVE PASS (batch, saat idle — bukan inline per note) ambil antrian
//      dan, untuk tiap note:
//        a. LINK: cari note lama yang relevan → buat link bertipe
//           (relates default; extends / derives determined oleh analyzer).
//        b. RESOLVE: kalau note baru KONFLIK dengan note lama (key sama,
//           nilai beda) → link 'updates', note lama jadi is_latest=0.
//        c. DECAY: episode yang basi → strength turun.
//   3. Note file .md di-update (kita BALIK ke file supaya edit manual user
//      ga ketimpa diam-diam — file = sumber kebenaran).
//
// BATCH (bukan per-note) itu penting: 1 LLM call per batch, bukan per note.
// Analizer LLM = opsional; tanpa LLM, evolve tetap jalan (link by keyword
// overlap + resolve by key conflict) — degraded tapi berguna.
//
// Written by K'

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { resolveNoteTarget } from './memory-paths.ts';
import {
  enqueueEvolve,
  getLinks,
  getNote,
  linkNotes,
  notesDir,
  peekQueue,
  dequeue,
  resolveUpdates,
  decayEpisodes,
  upsertNote,
  type LinkType,
  type MemoryNote,
  type NoteType,
} from './memory-graph.ts';

/** Catatan refleksi dari task yang selesai. */
export interface ReflectionInput {
  id: string;
  title: string;
  content: string;
  type?: NoteType;
  keywords?: string[];
  context?: string;
  tags?: string[];
  task_id?: string | null;
}

export interface EvolveOptions {
  /** Fungsi analisis LLM per-note (opsional). Return link + kontradiksi. */
  analyze?: (note: MemoryNote, candidates: MemoryNote[]) => Promise<{
    links?: Array<{ toId: string; type: LinkType; strength?: number }>;
    supersedes?: string[];
  }>;
  /**
   * Analyzer BATCH (M75) — 1 LLM call untuk semua note dalam satu pass.
   * Lebih murah daripada per-note. Kalau ada, dipakai lebih dulu; per-note
   * `analyze` dipanggil hanya untuk note yang batch analyzer ga tangani.
   */
  batchAnalyze?: (batch: Array<{ note: MemoryNote; candidates: MemoryNote[] }>) => Promise<{
    links?: Array<{ fromId: string; toId: string; type: LinkType; strength?: number }>;
    supersedes?: Array<{ fromId: string; toId: string }>;
  }>;
  /** Berapa note yang dilihat sebagai kandidat link. */
  candidateLimit?: number;
}

export interface EvolveResult {
  processed: number;
  linked: number;
  superseded: number;
  decayed: number;
}

/**
 * Tulis note refleksi (dari task selesai) — file .md + index + antrian.
 *
 * M74: `dir` = folder LOKAL (index db selalu lokal). Note file-nya ditulis
 * ke VAULT kalau kontennya aman (ga ada secret) dan vault dikonfigurasi;
 * kalau ada secret → file tetap lokal, ga pernah masuk shared storage.
 */
export function reflect(
  db: DatabaseSync,
  dir: string,
  input: ReflectionInput,
): MemoryNote {
  const target = resolveNoteTarget(input.content);
  const fileDir = target.target === 'vault' ? target.dir : dir;
  const note = upsertNote(db, fileDir, {
    id: input.id,
    title: input.title,
    type: input.type ?? 'fact',
    content: input.content,
    keywords: input.keywords ?? [],
    context: input.context ?? '',
    tags: input.tags ?? [],
    task_id: input.task_id ?? null,
  });
  enqueueEvolve(db, 'note', { id: input.id });
  return note;
}

/**
 * Jalankan satu evolve pass: proses antrian, link, resolve, decay.
 * Returns ringkasan. Idempotent-ish: item yang diproses dikeluarkan dari
 * antrian, jadi pass berikutnya ga memproses ulang.
 */
export async function evolvePass(
  db: DatabaseSync,
  dir: string,
  opts: EvolveOptions = {},
): Promise<EvolveResult> {
  const result: EvolveResult = { processed: 0, linked: 0, superseded: 0, decayed: 0 };
  const queue = peekQueue(db, 20);
  if (queue.length === 0) {
    result.decayed = decayEpisodes(db);
    return result;
  }

  const doneIds: number[] = [];

  // M73: proses DARI YANG TERBARU. Urutan lama-ke-baru bikin note LAMA yang
  // nge-supersede note BARU (konflik terbalik) — karena "note baru ganti
  // yang lama" cuma benar kalau yang diproses duluan = yang lebih baru.
  const items = queue
    .map((item) => {
      const payload = (item.payload ?? {}) as { id?: string };
      const note = payload.id ? getNote(db, payload.id) : null;
      return { item, note };
    })
    .filter((x) => x.note !== null)
    // created_at bisa sama (ms resolution!) → tie-break pakai seq (rowid).
    .sort((a, b) => {
      const ca = a.note!.created_at;
      const cb = b.note!.created_at;
      if (ca !== cb) return ca < cb ? 1 : -1; // DESC (terbaru dulu)
      return (b.note!.seq ?? 0) - (a.note!.seq ?? 0);
    });

  // M75: kumpulkan kandidat dulu, lalu SATU panggilan batch analyzer.
  const pending: Array<{ item: { id: number }; note: MemoryNote; candidates: MemoryNote[] }> = [];
  for (const { item, note } of items) {
    if (!note) continue;
    // Re-check dari DB (bukan dari cache di awal loop): note lain mungkin
    // barusan di-supersede pas diproses sebelumnya. Kalau tetap proses,
    // dua note bisa saling supersede (A supersede B DAN B supersede A).
    const fresh = getNote(db, note.id);
    if (!fresh) {
      doneIds.push(item.id);
      continue;
    }
    if (!fresh.is_latest) {
      doneIds.push(item.id);
      continue;
    }
    const candidates = findCandidates(db, fresh, opts.candidateLimit ?? 8);
    pending.push({ item, note: fresh, candidates });
  }

  // M75: SATU panggilan analyzer untuk seluruh batch (murah).
  const batchLinks = new Map<string, Array<{ toId: string; type: LinkType; strength?: number }>>();
  const batchSupersedes = new Map<string, string[]>();
  if (opts.batchAnalyze && pending.length > 0) {
    try {
      const r = await opts.batchAnalyze(pending.map((p) => ({ note: p.note, candidates: p.candidates })));
      for (const l of r.links ?? []) {
        const arr = batchLinks.get(l.fromId) ?? [];
        arr.push({ toId: l.toId, type: l.type, strength: l.strength ?? 1 });
        batchLinks.set(l.fromId, arr);
      }
      for (const s of r.supersedes ?? []) {
        const arr = batchSupersedes.get(s.fromId) ?? [];
        arr.push(s.toId);
        batchSupersedes.set(s.fromId, arr);
      }
    } catch {
      // analyzer batch gagal → fallback heuristics (per-note di bawah)
    }
  }

  for (const { item, note: fresh, candidates } of pending) {
    let links = batchLinks.get(fresh.id) ?? [];
    let supersedes = batchSupersedes.get(fresh.id) ?? [];

    // Note yang batch analyzer ga tangani → per-note analyzer (kalau ada).
    if (links.length === 0 && supersedes.length === 0 && opts.analyze) {
      try {
        const r = await opts.analyze(fresh, candidates);
        links = r.links ?? [];
        supersedes = r.supersedes ?? [];
      } catch {
        // analyzer gagal → fallback ke heuristics (di bawah)
      }
    }

    if (links.length === 0) links = heuristicLinks(fresh, candidates);
    if (supersedes.length === 0) supersedes = detectConflicts(fresh, candidates);

    // M75: dalam satu batch, HANYA note yang lebih baru boleh supersede yang
    // lebih lama. Tanpa ini, dua note yang saling tumpang tindih bisa saling
    // supersede (A supersede B DAN B supersede A → dua-duanya is_latest=0).
    if (supersedes.length > 0) {
      supersedes = supersedes.filter((oldId) => {
        const old = getNote(db, oldId);
        if (!old) return false;
        // same-ms created_at → pakai seq (rowid) sebagai penentu
        const newer =
          old.created_at < fresh.created_at ||
          (old.created_at === fresh.created_at && (old.seq ?? 0) < (fresh.seq ?? 0));
        return newer;
      });
    }

    for (const l of links) {
      if (l.toId === fresh.id) continue;
      if (!getNote(db, l.toId)) continue;
      linkNotes(db, fresh.id, l.toId, l.type, l.strength ?? 1);
      result.linked++;
    }
    for (const oldId of supersedes) {
      if (oldId === fresh.id || !getNote(db, oldId)) continue;
      resolveUpdates(db, fresh.id, oldId);
      linkNotes(db, fresh.id, oldId, 'updates', 1);
      result.superseded++;
    }

    // Tulis balik ke file .md — file = sumber kebenaran, index cuma cache.
    rewriteNoteFile(db, dir, fresh.id);
    result.processed++;
    doneIds.push(item.id);
  }

  dequeue(db, doneIds);
  result.decayed = decayEpisodes(db);
  return result;
}

/** Kandidat note: yang relevance-nya di atas ambang + yang ngelink ke note ini. */
function findCandidates(db: DatabaseSync, note: MemoryNote, limit: number): MemoryNote[] {
  const terms = new Set(
    [...note.keywords, ...note.tags, ...note.title.toLowerCase().split(/\W+/)]
      .map((t) => String(t).toLowerCase())
      .filter((t) => t.length >= 3)
  );
  const rows = db
    .prepare('SELECT rowid, * FROM memory_notes WHERE id != ? AND is_latest = 1')
    .all(note.id) as Record<string, unknown>[];

  const scored = rows
    .map((row) => {
      const other = getNote(db, String(row.id)) as MemoryNote;
      const otherHay = `${other.title}\n${other.content}\n${other.keywords.join(' ')} ${other.tags.join(' ')}`.toLowerCase();
      let overlap = 0;
      for (const t of terms) if (otherHay.includes(t)) overlap++;
      // note yang ngelink ke note ini = kandidat kuat (merekoneksi)
      const linked = getLinks(db, note.id).some(
        (l) => l.from_id === other.id || l.to_id === other.id
      );
      return { other, score: overlap + (linked ? 3 : 0) };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.other);
  return scored;
}

/** Heuristic link (tanpa LLM): kandidat yang keyword-nya tumpang tindih. */
function heuristicLinks(
  note: MemoryNote,
  candidates: MemoryNote[],
): Array<{ toId: string; type: LinkType; strength?: number }> {
  const out: Array<{ toId: string; type: LinkType; strength?: number }> = [];
  for (const c of candidates) {
    const shared = c.keywords.filter((k) => note.keywords.includes(k)).length;
    if (shared > 0) {
      out.push({ toId: c.id, type: 'relates', strength: Math.min(1, shared / 3) });
    }
  }
  return out;
}

/**
 * Deteksi konflik tanpa LLM: dua note dengan key/keyword sama tapi isi
 * berbeda → note baru dianggap update. Konservatif tapi TEPAT:
 * butuh (keyword overlap >= 1 ATAU title sama) DAN isi beda.
 *
 * M73: sebelumnya butuh overlap >= 2 → kasus nyata "key sama, value
 * berubah" (mis. deploy_tag v1 → v2) cuma punya 1 keyword, jadi konflik
 * ga pernah kedeteksi. Title sama = sinyal key sama yang kuat.
 */
function detectConflicts(note: MemoryNote, candidates: MemoryNote[]): string[] {
  const out: string[] = [];
  for (const c of candidates) {
    const shared = c.keywords.filter((k) => note.keywords.includes(k)).length;
    const sameTitle = c.title.trim().toLowerCase() === note.title.trim().toLowerCase();
    const different = c.content.trim() !== note.content.trim();
    if (different && (shared >= 1 || sameTitle)) out.push(c.id);
  }
  return out;
}

/** Tulis ulang file .md dari state db (tanpa menimpa edit manual user). */
function rewriteNoteFile(db: DatabaseSync, dir: string, id: string): void {
  const note = getNote(db, id);
  if (!note) return;
  const file = path.join(dir, `${id}.md`);
  // Kalau file hilang, jangan buat (user mungkin hapus sengaja).
  if (!fs.existsSync(file)) return;
  const raw = fs.readFileSync(file, 'utf8');
  // Pertahankan frontmatter user; update body saja kalau berubah.
  const marker = '---';
  const firstEnd = raw.indexOf(marker, 3);
  if (firstEnd === -1) return;
  const bodyStart = raw.indexOf('\n', firstEnd) + 1;
  const front = raw.slice(0, bodyStart);
  const existingBody = raw.slice(bodyStart).trim();
  const newBody = note.content.trim();
  if (existingBody === newBody) return;
  const title = note.title;
  const header = `# ${title}\n\n`;
  // Body lama = header + konten. Kalau body lama cuma header + konten, ganti.
  if (existingBody.startsWith(header)) {
    fs.writeFileSync(file, front + header + newBody + '\n', 'utf8');
  }
}

/** Hitung statistik memory (untuk /status & pulseline). */
export function memoryStats(db: DatabaseSync): {
  notes: number;
  links: number;
  latest: number;
  queue: number;
  byType: Record<string, number>;
} {
  const notes = Number((db.prepare('SELECT COUNT(*) AS n FROM memory_notes').get() as { n?: number })?.n ?? 0);
  const links = Number((db.prepare('SELECT COUNT(*) AS n FROM memory_links').get() as { n?: number })?.n ?? 0);
  const latest = Number((db.prepare('SELECT COUNT(*) AS n FROM memory_notes WHERE is_latest = 1').get() as { n?: number })?.n ?? 0);
  const queue = Number((db.prepare('SELECT COUNT(*) AS n FROM memory_queue').get() as { n?: number })?.n ?? 0);
  const byType: Record<string, number> = {};
  const rows = db.prepare('SELECT type, COUNT(*) AS n FROM memory_notes GROUP BY type').all() as Record<string, unknown>[];
  for (const r of rows) byType[String(r.type)] = Number(r.n ?? 0);
  return { notes, links, latest, queue, byType };
}
