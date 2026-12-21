// src/core/memory-graph.ts — Link-it, grow with u (M73, WS-1).
//
// DESAIN (lihat SPEC.md v0.2 → WS-1):
//  - Note = file .md (human-readable, Obsidian-style) + baris di SQLite.
//    File = sumber kebenaran yang portable; SQLite = index untuk query.
//  - Relasi BERTIPE (dari Supermemory): updates / extends / derives.
//    `updates` = fakta baru menggantikan yang lama (is_latest menandai
//    yang benar sekarang); `extends` = menambah detail, dua-duanya valid;
//    `derives` = kesimpulan yang ga pernah ditulis user.
//  - Tipe note: fact (awet) / preference (makin sering makin kuat) /
//    episode (decay kalau ga penting).
//  - EVOLVE = fase DEPENDENT: agent nulis note mentah → antri → evolve pass
//    (di batch, saat idle) yang nge-link, resolve kontradiksi, decay episode.
//
// Skema (tabel BARU — tabel existing agent_decisions/agent_learning/
// conversations ga disentuh, backward compatible):
//   memory_notes(id, path, title, type, content, keywords, context, tags,
//                created_at, updated_at, last_accessed, retrieval_count,
//                strength, is_latest, superseded_by, task_id, decay_at)
//   memory_links(from_id, to_id, type, strength, created_at)
//   memory_queue(id, kind, payload, created_at)  ← antrian evolve
//
// Written by K'

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type NoteType = 'fact' | 'preference' | 'episode';
export type LinkType = 'updates' | 'extends' | 'derives' | 'relates';

export interface MemoryNote {
  id: string;
  /** Urutan insert (rowid) — dipakai break tie saat created_at sama-ms. */
  seq?: number;
  path: string;
  title: string;
  type: NoteType;
  content: string;
  keywords: string[];
  context: string;
  tags: string[];
  created_at: string;
  updated_at: string;
  last_accessed: string;
  retrieval_count: number;
  strength: number;
  is_latest: boolean;
  superseded_by: string | null;
  task_id: string | null;
  decay_at: string | null;
}

export interface MemoryLink {
  from_id: string;
  to_id: string;
  type: LinkType;
  strength: number;
  created_at: string;
}

/** Folder note .md — default di dalam data dir (portable, bisa disync). */
export function notesDir(dataDir: string): string {
  return path.join(dataDir, 'memory');
}

let _db: DatabaseSync | null = null;
let _dbPath = '';

/** Buka (atau buat) db memory graph. */
export function openMemoryDb(dbPath: string): DatabaseSync {
  if (_db && _dbPath === dbPath) return _db;
  _dbPath = dbPath;
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_notes (
      id             TEXT PRIMARY KEY,
      path           TEXT NOT NULL,
      title          TEXT NOT NULL,
      type           TEXT NOT NULL DEFAULT 'fact',
      content        TEXT NOT NULL,
      keywords       TEXT NOT NULL DEFAULT '[]',
      context        TEXT NOT NULL DEFAULT '',
      tags           TEXT NOT NULL DEFAULT '[]',
      created_at     TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
      last_accessed  TEXT NOT NULL DEFAULT (datetime('now')),
      retrieval_count INTEGER NOT NULL DEFAULT 0,
      strength       REAL NOT NULL DEFAULT 1.0,
      is_latest      INTEGER NOT NULL DEFAULT 1,
      superseded_by  TEXT,
      task_id        TEXT,
      decay_at       TEXT
    );
    CREATE TABLE IF NOT EXISTS memory_links (
      from_id    TEXT NOT NULL,
      to_id      TEXT NOT NULL,
      type       TEXT NOT NULL DEFAULT 'relates',
      strength   REAL NOT NULL DEFAULT 1.0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (from_id, to_id, type)
    );
    CREATE TABLE IF NOT EXISTS memory_queue (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      kind       TEXT NOT NULL DEFAULT 'evolve',
      payload    TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_notes_type ON memory_notes(type);
    CREATE INDEX IF NOT EXISTS idx_notes_latest ON memory_notes(is_latest);
    CREATE INDEX IF NOT EXISTS idx_links_from ON memory_links(from_id);
    CREATE INDEX IF NOT EXISTS idx_links_to ON memory_links(to_id);
  `);
  _db = db;
  return db;
}

/** Test helper: tutup db (biar file bisa dihapus di Windows). */
export function closeMemoryDb(): void {
  if (_db) {
    try { _db.close(); } catch { /* ignore */ }
    _db = null;
    _dbPath = '';
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Simpan/upsert note + tulis file .md-nya. */
export function upsertNote(
  db: DatabaseSync,
  dir: string,
  note: {
    id: string;
    title: string;
    type?: NoteType;
    content: string;
    keywords?: string[];
    context?: string;
    tags?: string[];
    task_id?: string | null;
    decay_at?: string | null;
  },
): MemoryNote {
  const ts = nowIso();
  const noteType: NoteType = note.type ?? 'fact';
  const filePath = path.join(dir, `${note.id}.md`);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, renderNoteFile({ ...note, type: noteType }), 'utf8');

  const existing = db.prepare('SELECT rowid, * FROM memory_notes WHERE id = ?').get(note.id) as
    | (Record<string, unknown> | undefined)
    | undefined;
  const prevStrength = existing ? Number(existing.strength ?? 1) : 1;
  const prevRetrieval = existing ? Number(existing.retrieval_count ?? 0) : 0;

  db.prepare(`
    INSERT INTO memory_notes
      (id, path, title, type, content, keywords, context, tags, created_at,
       updated_at, last_accessed, retrieval_count, strength, is_latest,
       superseded_by, task_id, decay_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      type = excluded.type,
      content = excluded.content,
      keywords = excluded.keywords,
      context = excluded.context,
      tags = excluded.tags,
      updated_at = excluded.updated_at,
      strength = excluded.strength,
      task_id = excluded.task_id,
      decay_at = excluded.decay_at
  `).run(
    note.id,
    filePath,
    note.title,
    noteType,
    note.content,
    JSON.stringify(note.keywords ?? []),
    note.context ?? '',
    JSON.stringify(note.tags ?? []),
    existing ? String(existing.created_at) : ts,
    ts,
    existing ? String(existing.last_accessed) : ts,
    prevRetrieval,
    prevStrength,
    note.task_id ?? null,
    note.decay_at ?? null,
  );
  return getNote(db, note.id) as MemoryNote;
}

/** Render note ke format .md (Obsidian-style, + frontmatter). */
export function renderNoteFile(note: {
  id: string;
  title: string;
  type: NoteType;
  content: string;
  keywords?: string[];
  context?: string;
  tags?: string[];
  task_id?: string | null;
}): string {
  const lines: string[] = [];
  lines.push('---');
  lines.push(`id: ${note.id}`);
  lines.push(`title: ${note.title}`);
  lines.push(`type: ${note.type}`);
  if (note.context) lines.push(`context: ${note.context}`);
  if (note.keywords?.length) lines.push(`keywords: [${note.keywords.join(', ')}]`);
  if (note.tags?.length) lines.push(`tags: [${note.tags.join(', ')}]`);
  if (note.task_id) lines.push(`task: ${note.task_id}`);
  lines.push(`created: ${nowIso()}`);
  lines.push('---');
  lines.push('');
  lines.push(`# ${note.title}`);
  lines.push('');
  lines.push(note.content);
  lines.push('');
  return lines.join('\n');
}

/** Ambil satu note. */
export function getNote(db: DatabaseSync, id: string): MemoryNote | null {
  const row = db.prepare('SELECT rowid, * FROM memory_notes WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  return rowToNote(row);
}

function rowToNote(row: Record<string, unknown>): MemoryNote {
  return {
    id: String(row.id),
    // seq butuh `SELECT rowid, *` — `SELECT *` ga ngembaliin rowid, jadi
    // seq selalu 0 dan tie-break same-ms di evolve/retrieval ga pernah jalan.
    seq: Number(row.rowid ?? 0),
    path: String(row.path),
    title: String(row.title),
    type: (row.type as NoteType) ?? 'fact',
    content: String(row.content ?? ''),
    keywords: safeParseArray(String(row.keywords ?? '[]')),
    context: String(row.context ?? ''),
    tags: safeParseArray(String(row.tags ?? '[]')),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    last_accessed: String(row.last_accessed),
    retrieval_count: Number(row.retrieval_count ?? 0),
    strength: Number(row.strength ?? 1),
    is_latest: Number(row.is_latest ?? 1) === 1,
    superseded_by: (row.superseded_by as string | null) ?? null,
    task_id: (row.task_id as string | null) ?? null,
    decay_at: (row.decay_at as string | null) ?? null,
  };
}

function safeParseArray(s: string): string[] {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/** Tambah link antar note. */
export function linkNotes(
  db: DatabaseSync,
  fromId: string,
  toId: string,
  type: LinkType = 'relates',
  strength = 1.0,
): void {
  db.prepare(`
    INSERT INTO memory_links (from_id, to_id, type, strength, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(from_id, to_id, type) DO UPDATE SET
      strength = MAX(strength, excluded.strength)
  `).run(fromId, toId, type, strength, nowIso());
}

/** Ambil semua link dari note. */
export function getLinks(db: DatabaseSync, id: string): MemoryLink[] {
  const rows = db
    .prepare('SELECT * FROM memory_links WHERE from_id = ? OR to_id = ?')
    .all(id, id) as Record<string, unknown>[];
  return rows.map((r) => ({
    from_id: String(r.from_id),
    to_id: String(r.to_id),
    type: r.type as LinkType,
    strength: Number(r.strength ?? 1),
    created_at: String(r.created_at),
  }));
}

/** Catat note di-antrian evolve. */
export function enqueueEvolve(db: DatabaseSync, kind: string, payload: unknown): number {
  const res = db
    .prepare('INSERT INTO memory_queue (kind, payload) VALUES (?, ?)')
    .run(kind, JSON.stringify(payload ?? {}));
  return Number(res.lastInsertRowid);
}

/** Ambil isi antrian (belum diproses). */
export function peekQueue(db: DatabaseSync, limit = 20): Array<{ id: number; kind: string; payload: unknown }> {
  const rows = db
    .prepare('SELECT id, kind, payload FROM memory_queue ORDER BY id LIMIT ?')
    .all(limit) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    kind: String(r.kind),
    payload: safeParseObject(String(r.payload ?? '{}')),
  }));
}

function safeParseObject(s: string): unknown {
  try { return JSON.parse(s); } catch { return {}; }
}

/** Hapus item dari antrian setelah diproses. */
export function dequeue(db: DatabaseSync, ids: number[]): void {
  if (!ids.length) return;
  const stmt = db.prepare('DELETE FROM memory_queue WHERE id = ?');
  for (const id of ids) stmt.run(id);
}

/** Jumlah antrian (untuk status bar / pulseline). */
export function queueSize(db: DatabaseSync): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM memory_queue').get() as { n?: number };
  return Number(row?.n ?? 0);
}

/**
 * Resolve relasi `updates`: note lama jadi bukan-latest, note baru jadi
 *superseding. Ini yang bikin "yang benar sekarang" bisa dicari tanpa
 * menghapus sejarah.
 */
export function resolveUpdates(db: DatabaseSync, newId: string, oldId: string): void {
  db.prepare('UPDATE memory_notes SET is_latest = 0, superseded_by = ? WHERE id = ?')
    .run(newId, oldId);
  db.prepare('UPDATE memory_notes SET is_latest = 1 WHERE id = ?').run(newId);
}

/**
 * Decay episode: episode yang sudah lewat decay_at (atau terlalu lama ga
 * diakses) jadi lemah — strength turun, dan kalau sudah jauh di bawah ambang
 * ditandai expired (is_latest = 0). Tidak dihapus (sejarah utuh).
 */
export function decayEpisodes(db: DatabaseSync, now = nowIso()): number {
  const rows = db
    .prepare("SELECT id, decay_at, last_accessed, strength FROM memory_notes WHERE type = 'episode' AND is_latest = 1")
    .all() as Record<string, unknown>[];
  let changed = 0;
  const upd = db.prepare('UPDATE memory_notes SET strength = ?, is_latest = ?, updated_at = ? WHERE id = ?');
  for (const r of rows) {
    const decayAt = (r.decay_at as string | null) ?? null;
    const lastAcc = String(r.last_accessed ?? '');
    const expired = decayAt ? decayAt <= now : false;
    const stale = lastAcc ? daysSince(lastAcc) > 30 : false;
    if (!expired && !stale) continue;
    const strength = Math.max(0, Number(r.strength ?? 1) - 0.3);
    upd.run(strength, strength <= 0.2 ? 0 : 1, now, String(r.id));
    changed++;
  }
  return changed;
}

function daysSince(iso: string): number {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 0;
  return (Date.now() - t) / 86_400_000;
}

/**
 * Retrieval hybrid: keyword match (LIKE, cross-platform, tanpa FTS5 biar
 * ga ribet di Windows) + 1-hop link expansion + boost dari strength &
 * retrieval_count. Ranking sederhana tapi nunjukin bentuk "grow".
 */
export function retrieveNotes(
  db: DatabaseSync,
  query: string,
  opts: { limit?: number; expand?: boolean } = {},
): MemoryNote[] {
  const limit = opts.limit ?? 5;
  const expand = opts.expand !== false;
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);

  const rows = db
    .prepare("SELECT rowid, * FROM memory_notes WHERE is_latest = 1")
    .all() as Record<string, unknown>[];

  const scored = rows.map((row) => {
    const note = rowToNote(row);
    let score = 0;
    const hay = `${note.title}\n${note.content}\n${note.keywords.join(' ')} ${note.tags.join(' ')} ${note.context}`.toLowerCase();
    for (const t of terms) {
      if (hay.includes(t)) score += 1;
    }
    // keyword exact match lebih berat
    for (const k of note.keywords) {
      if (k && query.toLowerCase().includes(k.toLowerCase())) score += 2;
    }
    score += note.strength * 0.5;
    score += Math.min(note.retrieval_count, 10) * 0.1;
    // Recency sebagai pengaman: note lama yang sering ke-recall makin kuat
    // (retrieval_count), jadi tanpa ini koreksi baru bisa kalah ranking
    // dari nilai lama yang belum ke-supersede. Bonus kecil (maks 0.3,
    // meluruh ~30 hari) — cukup buat mecah seri, ga ngalahin keyword match.
    const ageDays = daysSince(note.created_at);
    if (Number.isFinite(ageDays)) score += 0.3 * Math.max(0, 1 - ageDays / 30);
    return { note, score };
  });

  // Skor sama → yang lebih baru duluan (seq = urutan insert).
  const byScoreThenNewest = (
    a: { note: MemoryNote; score: number },
    b: { note: MemoryNote; score: number },
  ) => b.score - a.score || (b.note.seq ?? 0) - (a.note.seq ?? 0);

  let best = scored.filter((s) => s.score > 0).sort(byScoreThenNewest).slice(0, limit);

  // 1-hop expansion: note yang ngelink ke hasil teratas ikut masuk.
  if (expand && best.length > 0) {
    const seen = new Set(best.map((b) => b.note.id));
    const extra: Array<{ note: MemoryNote; score: number }> = [];
    for (const b of best) {
      for (const link of getLinks(db, b.note.id)) {
        const otherId = link.from_id === b.note.id ? link.to_id : link.from_id;
        if (seen.has(otherId)) continue;
        const other = getNote(db, otherId);
        if (!other) continue;
        seen.add(otherId);
        extra.push({ note: other, score: b.score * 0.5 * link.strength });
      }
    }
    best = [...best, ...extra].sort(byScoreThenNewest).slice(0, limit);
  }

  // Catat akses (retrieval_count naik) — helps "grow".
  const bump = db.prepare('UPDATE memory_notes SET retrieval_count = retrieval_count + 1, last_accessed = ? WHERE id = ?');
  for (const b of best) bump.run(nowIso(), b.note.id);

  return best.map((b) => b.note);
}

/** Reindex: bangun ulang index dari file .md (untuk device yang cuma sync file). */
/**
 * Reindex dari file .md (device yang cuma sync file).
 * M74: menerima BANYAK folder (vault + lokal) — note bisa tersebar di dua
 * tempat; keduanya di-index, dan file yang lebih baru (updated_at di
 * frontmatter atau mtime) menang kalau ID-nya sama.
 */
export function reindexFromFiles(db: DatabaseSync, dirs: string | string[]): number {
  const list = Array.isArray(dirs) ? dirs : [dirs];
  let count = 0;
  for (const dir of list) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.md')) continue;
      const full = path.join(dir, file);
      const raw = fs.readFileSync(full, 'utf8');
      const fm = parseFrontmatter(raw);
      if (!fm.id) continue;
      const body = raw.slice(raw.indexOf('---', raw.indexOf('---') + 3) + 3).trim();
      const fmKeywords = Array.isArray(fm.keywords) ? fm.keywords : [];
      const fmTags = Array.isArray(fm.tags) ? fm.tags : [];
      upsertNote(db, dir, {
        id: String(fm.id),
        title: typeof fm.title === 'string' ? fm.title : String(fm.id),
        type: (typeof fm.type === 'string' ? fm.type : 'fact') as NoteType,
        content: body,
        keywords: fmKeywords,
        context: typeof fm.context === 'string' ? fm.context : '',
        tags: fmTags,
      });
      count++;
    }
  }
  return count;
}

/** Parse frontmatter YAML sederhana (key: value + [a, b]). */
export function parseFrontmatter(raw: string): Record<string, string | string[] | undefined> {
  const out: Record<string, string | string[] | undefined> = {};
  if (!raw.startsWith('---')) return out;
  const end = raw.indexOf('---', 3);
  if (end === -1) return out;
  const block = raw.slice(3, end);
  for (const line of block.split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (val.startsWith('[') && val.endsWith(']')) {
      out[key] = val.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean);
    } else {
      out[key] = val;
    }
  }
  return out;
}
