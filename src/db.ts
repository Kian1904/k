import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import fs from 'fs';
import os from 'os';

// M46: data dir baru `~/.kian_data`. Kalau folder lama `~/.krouter_data` sudah
// ada dan folder baru belum, pakai yang lama supaya riwayat user gak hilang.
function resolveDataDir(): string {
  // M72 (WS-3): os.homedir() di Windows baca USERPROFILE, bukan HOME — jadi
  // test yang set HOME ga kepengaruh. Hormati HOME dulu kalau diset (dipakai
  // test & sandboxing), baru fallback ke os.homedir().
  const home = process.env.HOME || os.homedir();
  const nextDir = path.join(home, '.kian_data');
  const legacyDir = path.join(home, '.krouter_data');
  if (fs.existsSync(nextDir)) return nextDir;
  if (fs.existsSync(legacyDir)) return legacyDir;
  return nextDir;
}

const DATA_DIR = resolveDataDir();
const DB_PATH = path.join(DATA_DIR, 'kian.db');

// ── Row types (bentuk kolom aktual di DB) ───────────────────────────────────

export interface ConversationRow {
  id: number;
  thread_id: number;
  role: string;
  content: string;
  action_type?: string | null;
  detail?: string | null;
  reasoning?: string | null;
  approved?: number | null;
  created_at?: string;
  session_id?: string;
  thread_title?: string | null;
}

export interface ThreadRow {
  id: number;
  title: string | null;
  created_at: string;
  updated_at: string;
}

export interface SnapshotRow {
  id: number;
  filepath: string;
  content: string;
  is_new_file: number;
  created_at: string;
}

export interface SnapshotListItem {
  filepath: string;
  last_snapshot: string;
  versions: number;
}

export interface DecisionRow {
  id: number;
  key: string;
  value: string;
  context: string | null;
  created_at: string;
}

export interface LearningRow {
  id: number;
  summary: string;
  source_ids: string | null;
  created_at: string;
}

export interface RunResult {
  changes: number | bigint;
  lastInsertRowid: number | bigint;
}

// ── Jobs (M111) ─────────────────────────────────────────────────────────────
// Job = kerjaan terjadwal yang PUNYA identitas tetap (mis. "pagi-triage").
// Tiap kali job dijalankan lahir satu row di job_attempts. Attempt adalah unit
// yang dicatat: mulai, selesai, exit code, ringkasan.
//
// Kenapa attempt dipisah dari job: idempotency. Kalau semuanya ditumpuk di satu
// row job, retry dan run baru kelihatan sama, dan lo gak bisa jawab "pagi ini
// sukses apa gagal". Kuncinya (job_id, attempt_no), bukan timestamp — dua run
// yang lahir di detik yang sama tetap dua row berbeda, dan run yang di-retry
// gak bisa nyamar jadi run baru.

export type JobAttemptStatus = 'running' | 'succeeded' | 'failed' | 'timeout' | 'killed' | 'cancelled';

export interface JobRow {
  id: string;
  name: string;
  schedule: string | null;
  command: string;
  cwd: string | null;
  enabled: number;
  created_at: string;
  updated_at: string;
}

export interface JobAttemptRow {
  id: number;
  job_id: string;
  attempt_no: number;
  status: JobAttemptStatus;
  started_at: string;
  finished_at: string | null;
  exit_code: number | null;
  summary: string | null;
  log_path: string | null;
  /** Slot jadwal yang memicu attempt ini (mis. "2026-12-28T07:00"), null kalau dijalankan manual. */
  slot: string | null;
  /**
   * PID proses yang memegang attempt ini. NULL = tidak diketahui (row lama,
   * atau attempt yang dibuka tanpa PID).
   */
  pid: number | null;
  /**
   * Detak terakhir pemilik attempt (ISO, UTC). NULL = tidak diketahui.
   * Dipakai reconcile: attempt yang heartbeat-nya basi dan PID-nya sudah mati
   * baru boleh ditutup. Tanpa ini, daemon kedua menutup job yang masih hidup
   * di daemon pertama.
   */
  heartbeat_at: string | null;
}

// node:sqlite mengembalikan Record<string, SQLOutputValue> tanpa bentuk tetap.
// Semua hasil query dilewatkan helper ini — satu tempat untuk cast via unknown.
function asRows<T>(result: unknown): T[] { return result as T[]; }
function asRow<T>(result: unknown): T { return result as T; }

let _db: DatabaseSync | null = null;

function _open(): DatabaseSync {
  if (_db) return _db;
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

  _db = new DatabaseSync(DB_PATH);
  _db.exec('PRAGMA journal_mode = WAL');
  _db.exec('PRAGMA foreign_keys = ON');

  // Check if table exists and migrate if needed
  const tables = asRows<{ name?: string }>(_db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('conversations', 'conversation_threads');").all());
  const hasConversationsTable = tables.some(t => t.name === 'conversations');
  const hasThreadsTable = tables.some(t => t.name === 'conversation_threads');

  // Create tables if they don't exist
  if (!hasThreadsTable) {
    _db.exec(`
      CREATE TABLE conversation_threads (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        title        TEXT,
        created_at   TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  }

  if (!hasConversationsTable) {
    _db.exec(`
      CREATE TABLE conversations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        thread_id    INTEGER NOT NULL DEFAULT 1,
        role         TEXT NOT NULL DEFAULT 'user',
        content      TEXT NOT NULL,
        action_type  TEXT,
        detail       TEXT,
        reasoning    TEXT,
        approved     INTEGER,
        created_at   TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (thread_id) REFERENCES conversation_threads(id) ON DELETE CASCADE
      )
    `);
  } else {
    // Check kolom yang mungkin belum ada (migrasi incremental dari schema lama)
    const columns = asRows<{ name?: string }>(_db.prepare("PRAGMA table_info(conversations)").all());
    const colNames = columns.map(col => col.name);

    if (!colNames.includes('thread_id')) {
      _db.exec("ALTER TABLE conversations ADD COLUMN thread_id INTEGER NOT NULL DEFAULT 1");
    }
    if (!colNames.includes('role')) {
      _db.exec("ALTER TABLE conversations ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
    }
    if (!colNames.includes('action_type')) {
      _db.exec("ALTER TABLE conversations ADD COLUMN action_type TEXT");
    }
    if (!colNames.includes('detail')) {
      _db.exec("ALTER TABLE conversations ADD COLUMN detail TEXT");
    }
    if (!colNames.includes('reasoning')) {
      _db.exec("ALTER TABLE conversations ADD COLUMN reasoning TEXT");
    }
    if (!colNames.includes('approved')) {
      _db.exec("ALTER TABLE conversations ADD COLUMN approved INTEGER");
    }
  }

  // Create other tables if they don't exist
  if (!_db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='agent_decisions';").get()) {
    _db.exec(`
      CREATE TABLE agent_decisions (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        key        TEXT NOT NULL,
        value      TEXT NOT NULL,
        context    TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  }

  if (!_db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='agent_learning';").get()) {
    _db.exec(`
      CREATE TABLE agent_learning (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        summary    TEXT NOT NULL,
        source_ids TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  }

  if (!_db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='snapshots';").get()) {
    _db.exec(`
      CREATE TABLE snapshots (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        filepath   TEXT NOT NULL,
        content    TEXT NOT NULL,
        is_new_file INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  } else {
    // Migrasi: kolom penanda file BARU (rollback = hapus file, bukan tulis kosong).
    // Baris lama dpt DEFAULT 0 = "file lama sebelum edit" — benar utk semua snapshot historis.
    const snapCols = asRows<{ name?: string }>(_db.prepare("PRAGMA table_info(snapshots)").all());
    if (!snapCols.some(c => c.name === 'is_new_file')) {
      _db.exec("ALTER TABLE snapshots ADD COLUMN is_new_file INTEGER NOT NULL DEFAULT 0");
    }
  }

  // M111: jobs + job_attempts. Job itu identitas kerjaan, attempt itu satu
  // eksekusi. UNIQUE(job_id, attempt_no) yang bikin retry gak bisa dobel:
  // INSERT attempt kedua dengan nomor sama gagal di level DB, bukan di level
  // kode yang bisa lupa ngecek.
  if (!_db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='jobs';").get()) {
    _db.exec(`
      CREATE TABLE jobs (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        schedule   TEXT,
        command    TEXT NOT NULL,
        cwd        TEXT,
        enabled    INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  }

  if (!_db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='job_attempts';").get()) {
    _db.exec(`
      CREATE TABLE job_attempts (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id      TEXT NOT NULL,
        attempt_no  INTEGER NOT NULL,
        status      TEXT NOT NULL,
        started_at  TEXT NOT NULL DEFAULT (datetime('now')),
        finished_at TEXT,
        exit_code   INTEGER,
        summary     TEXT,
        log_path    TEXT,
        slot        TEXT,
        pid         INTEGER,
        heartbeat_at TEXT,
        UNIQUE (job_id, attempt_no),
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      )
    `);
    _db.exec('CREATE INDEX IF NOT EXISTS idx_job_attempts_job ON job_attempts(job_id, attempt_no DESC)');
  } else {
    // Migrasi: kolom `slot` + pengunci slot.
    //
    // UNIQUE(job_id, attempt_no) TIDAK mencegah satu jadwal jalan dua kali:
    // attempt_no dihitung MAX+1, jadi run kedua dapat nomor baru dan lolos.
    // Yang benar-benar mengunci adalah UNIQUE(job_id, slot) — dan itu juga satu-
    // satunya yang berlaku antar-proses: dua scheduler di dua terminal tidak
    // saling lihat guard di memori, tapi INSERT kedua ditolak DB.
    //
    // Baris lama punya slot NULL. SQLite menganggap NULL berbeda satu sama lain
    // di UNIQUE, jadi row historis tidak saling bentrok — dan run manual (yang
    // juga NULL) tetap boleh berapa kali pun.
    const attCols = asRows<{ name?: string }>(_db.prepare("PRAGMA table_info(job_attempts)").all());
    if (!attCols.some(c => c.name === 'slot')) {
      _db.exec('ALTER TABLE job_attempts ADD COLUMN slot TEXT');
    }
    // Migrasi: kolom `pid` + `heartbeat_at`.
    //
    // Reconcile lama menutup SEMUA row 'running' tanpa nanya apa prosesnya masih
    // hidup. Itu aman cuma selama satu daemon. Begitu ada dua (Termux + cron),
    // daemon kedua nyala → row job yang sedang jalan di daemon pertama ditutup
    // 'killed' → finishAttempt yang asli nanti gagal karena row-nya sudah
    // ditutup duluan, dan laporannya bilang "dibunuh" padahal sukses.
    //
    // Dua kolom ini yang bikin reconcile bisa jujur: siapa pemiliknya (pid) dan
    // kapan terakhir hidup (heartbeat_at). Row lama tetap NULL — untuk mereka
    // berlaku aturan konservatif (lihat reconcileStaleAttempts).
    if (!attCols.some(c => c.name === 'pid')) {
      _db.exec('ALTER TABLE job_attempts ADD COLUMN pid INTEGER');
    }
    if (!attCols.some(c => c.name === 'heartbeat_at')) {
      _db.exec('ALTER TABLE job_attempts ADD COLUMN heartbeat_at TEXT');
    }
  }

  // Unik per slot, hanya untuk row yang punya slot. Dipisah dari CREATE TABLE
  // supaya bisa dipasang juga pada DB lama yang baru dimigrasi di atas.
  _db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_job_attempts_slot
      ON job_attempts(job_id, slot) WHERE slot IS NOT NULL
  `);

  return _db;
}

export function createThread(title: string | null = null): number | bigint {
  const db = _open();
  const result = db.prepare(`
    INSERT INTO conversation_threads (title)
    VALUES (@title)
  `).run({ title: title || null });
  return result.lastInsertRowid;
}

export function getThread(threadId: number): ThreadRow | undefined {
  const db = _open();
  return asRow<ThreadRow | undefined>(db.prepare(`
    SELECT * FROM conversation_threads WHERE id = ?
  `).get(threadId));
}

export function updateThreadTitle(threadId: number, title: string): RunResult {
  const db = _open();
  return asRow<RunResult>(db.prepare(`
    UPDATE conversation_threads SET title = ?, updated_at = datetime('now') WHERE id = ?
  `).run(title, threadId));
}

export interface LogStepInput {
  threadId?: number | null;
  role?: string;
  content?: string | null;
  /** Alias legacy untuk content — pemanggil lama kirim {task, actionType, ...} */
  task?: string | null;
  actionType?: string | null;
  detail?: unknown;
  reasoning?: string | null;
  approved?: boolean | null;
  /** Dikirim sebagian pemanggil; logStep mengabaikannya (tidak ada kolomnya). */
  verified?: boolean | null;
}

export function logStep({ threadId, role, content, task, actionType, detail, reasoning, approved }: LogStepInput): RunResult | null {
  // Normalisasi shape legacy: pemanggil lama kirim {task, actionType, ...}
  // tanpa threadId/role/content — tanpa ini SQLite nolak bind (ERR_INVALID_ARG_TYPE),
  // lihat FINDING "logStep crash kalau threadId=null".
  const finalContent = content ?? task;
  const finalRole = role ?? 'assistant';
  // thread_id NOT NULL + FK ke conversation_threads: tanpa thread gak ada tempat
  // nyimpan -> skip dgn damai (return null), jangan crash.
  if (threadId == null || finalContent == null) return null;

  const db = _open();

  // Deteksi kolom "warisan" schema lama yang mungkin masih NOT NULL di tabel fisik lo
  // (session_id gak ada di CREATE TABLE versi sekarang, tapi kalau db lo pernah dibuat
  // dari versi lebih lama yang punya kolom itu, INSERT wajib ngisi biar gak kena
  // NOT NULL constraint).
  const columns = asRows<{ name?: string }>(db.prepare("PRAGMA table_info(conversations)").all());
  const hasSessionId = columns.some(col => col.name === 'session_id');

  if (hasSessionId) {
    return asRow<RunResult>(db.prepare(`
      INSERT INTO conversations (thread_id, role, content, action_type, detail, reasoning, approved, session_id)
      VALUES (@threadId, @role, @content, @actionType, @detail, @reasoning, @approved, @sessionId)
    `).run({
      threadId,
      role: finalRole,
      content: finalContent,
      actionType: actionType || null,
      detail: detail ? JSON.stringify(detail) : null,
      reasoning: reasoning || null,
      approved: approved !== undefined ? (approved ? 1 : 0) : null,
      sessionId: String(threadId)
    }));
  }

  return asRow<RunResult>(db.prepare(`
    INSERT INTO conversations (thread_id, role, content, action_type, detail, reasoning, approved)
    VALUES (@threadId, @role, @content, @actionType, @detail, @reasoning, @approved)
  `).run({
    threadId,
    role: finalRole,
    content: finalContent,
    actionType: actionType || null,
    detail: detail ? JSON.stringify(detail) : null,
    reasoning: reasoning || null,
    approved: approved !== undefined ? (approved ? 1 : 0) : null
  }));
}

export function getConversation(threadId: number, limit: number = 50): ConversationRow[] {
  const db = _open();
  // Check if thread_id column exists to determine query structure
  const columns = asRows<{ name?: string }>(db.prepare("PRAGMA table_info(conversations)").all());
  const hasThreadIdColumn = columns.some(col => col.name === 'thread_id');

  if (hasThreadIdColumn) {
    return asRows<ConversationRow>(db.prepare(`
      SELECT * FROM conversations WHERE thread_id = ? ORDER BY id ASC LIMIT ?
    `).all(threadId, limit));
  } else {
    // Fallback for old structure without thread_id
    // Ensure role column is included with default 'user' value
    const oldColumns = asRows<{ name?: string }>(db.prepare("PRAGMA table_info(conversations)").all());
    const hasRoleColumn = oldColumns.some(col => col.name === 'role');

    const selectSql = hasRoleColumn
      ? `SELECT *, 1 as thread_id FROM conversations ORDER BY id ASC LIMIT ?`
      : `SELECT id, 1 as thread_id, 'user' as role, content FROM conversations ORDER BY id ASC LIMIT ?`;

    return asRows<ConversationRow>(db.prepare(selectSql).all(limit));
  }
}

/**
 * M81 — N pesan TERAKHIR dari satu thread (urut kronologis, lama → baru).
 *
 * `getConversation(threadId, limit)` ambil N pesan PERTAMA (ORDER BY id ASC
 * LIMIT). Dipakai buat context causal chat → yang kepakai justru pesan LAMA,
 * bukan yang terbaru. Fungsi ini yang benar buat konteks: ambil dari belakang.
 */
export function getRecentConversation(threadId: number, limit: number = 10): ConversationRow[] {
  const db = _open();
  const columns = asRows<{ name?: string }>(db.prepare("PRAGMA table_info(conversations)").all());
  const hasThreadIdColumn = columns.some(col => col.name === 'thread_id');

  if (!hasThreadIdColumn) {
    // Schema lama tanpa thread_id: ga bisa filter per thread.
    return asRows<ConversationRow>(db.prepare(
      "SELECT *, 1 as thread_id FROM conversations ORDER BY id DESC LIMIT ?"
    ).all(limit)).reverse();
  }

  const rows = asRows<ConversationRow>(db.prepare(
    "SELECT * FROM conversations WHERE thread_id = ? ORDER BY id DESC LIMIT ?"
  ).all(threadId, limit));
  return rows.reverse();
}

export function getRecentConversations(limit: number = 10): ConversationRow[] {
  const db = _open();
  // Check if thread_id column exists to determine query structure
  const columns = asRows<{ name?: string }>(db.prepare("PRAGMA table_info(conversations)").all());
  const hasThreadIdColumn = columns.some(col => col.name === 'thread_id');

  if (hasThreadIdColumn) {
    return asRows<ConversationRow>(db.prepare(`
      SELECT c.*, ct.title as thread_title
      FROM conversations c
      JOIN conversation_threads ct ON c.thread_id = ct.id
      ORDER BY c.id DESC LIMIT ?
    `).all(limit));
  } else {
    // Fallback for old structure without thread_id
    return asRows<ConversationRow>(db.prepare(`
      SELECT c.*, NULL as thread_title, 1 as thread_id
      FROM conversations c
      ORDER BY c.id DESC LIMIT ?
    `).all(limit));
  }
}

export function getAllThreads(limit: number = 20): ThreadRow[] {
  const db = _open();
  return asRows<ThreadRow>(db.prepare(`
    SELECT * FROM conversation_threads ORDER BY updated_at DESC LIMIT ?
  `).all(limit));
}

export function getDbPath(): string {
  return DB_PATH;
}

export function saveDecision({ key, value, context }: { key: string; value: string; context?: string | null }): RunResult {
  const db = _open();
  return asRow<RunResult>(db.prepare(`
    INSERT INTO agent_decisions (key, value, context)
    VALUES (@key, @value, @context)
  `).run({ key, value, context: context || null }));
}

export function getRecentDecisions(limit: number = 5): DecisionRow[] {
  const db = _open();
  return asRows<DecisionRow>(db.prepare(`SELECT * FROM agent_decisions ORDER BY id DESC LIMIT ?`).all(limit));
}

export function saveSnapshot({ filepath, content, isNewFile = false }: { filepath: string; content: string; isNewFile?: boolean }): RunResult {
  const db = _open();
  return asRow<RunResult>(db.prepare(`
   INSERT INTO snapshots (filepath, content, is_new_file)
   VALUES (@filepath, @content, @isNewFile)
  `).run({ filepath, content: content ?? '', isNewFile: isNewFile ? 1 : 0 }));
}

export function getLatestSnapshot(filepath: string): SnapshotRow | undefined {
  const db = _open();
  return asRow<SnapshotRow | undefined>(db.prepare(`
   SELECT * FROM snapshots WHERE filepath = ? ORDER BY id DESC LIMIT 1`).get(filepath));
}

export function listSnapshots(): SnapshotListItem[] {
  const db = _open();
  return asRows<SnapshotListItem>(db.prepare(`
   SELECT filepath, MAX(created_at) as last_snapshot, COUNT(*) as versions
   FROM snapshots GROUP BY filepath ORDER BY last_snapshot DESC`).all());
}

export function countConversations(): number {
  const db = _open();
  return asRow<{ count: number }>(db.prepare(`SELECT COUNT(*) as count FROM conversations`).get()).count;
}

export function getOldConversations(limit: number): ConversationRow[] {
  const db = _open();
  return asRows<ConversationRow>(db.prepare(`SELECT * FROM conversations ORDER BY id ASC LIMIT ?`).all(limit));
}

export function deleteConversationsByIds(ids: Array<string | number>): RunResult {
  const db = _open();
  const placeholders = ids.map(() => '?').join(',');
  return asRow<RunResult>(db.prepare(`DELETE FROM conversations WHERE id IN (${placeholders})`).run(...ids));
}

export function saveLearningSummary({ summary, sourceIds }: { summary: string; sourceIds: unknown }): RunResult {
  const db = _open();
  return asRow<RunResult>(db.prepare(`
    INSERT INTO agent_learning (summary, source_ids)
    VALUES (@summary, @sourceIds)
  `).run({ summary, sourceIds: JSON.stringify(sourceIds) }));
}

// ── Retrieval (M54) ──────────────────────────────────────────────────────────
// Sebelum ini, memory cuma bisa dibaca "N terbaru" — keputusan relevan dari
// task lama hilang. Fungsi di bawah memberi cara ambil berdasarkan RELEVANSI.

/**
 * Ambil SEMUA keputusan (buat scoring di memory-retrieval).
 */
export function getAllDecisions(): DecisionRow[] {
  const db = _open();
  return asRows<DecisionRow>(db.prepare(`SELECT * FROM agent_decisions ORDER BY id DESC`).all());
}

/**
 * Ambil SEMUA ringkasan learning.
 */
export function getAllLearningSummaries(): LearningRow[] {
  const db = _open();
  return asRows<LearningRow>(db.prepare(`SELECT * FROM agent_learning ORDER BY id DESC`).all());
}

/**
 * Cari keputusan berdasarkan key (exact match, case-insensitive).
 */
export function getDecisionsByKey(key: string): DecisionRow[] {
  const db = _open();
  return asRows<DecisionRow>(db.prepare(`SELECT * FROM agent_decisions WHERE LOWER(key) = LOWER(?) ORDER BY id DESC`).all(key));
}

/**
 * Ambil keputusan yang dibuat setelah timestamp tertentu.
 * @param since - ISO/SQLite datetime
 */
export function getDecisionsSince(since: string): DecisionRow[] {
  const db = _open();
  return asRows<DecisionRow>(db.prepare(`SELECT * FROM agent_decisions WHERE created_at >= ? ORDER BY id DESC`).all(since));
}

/**
 * Statistik memory — buat diagnosa / test.
 */
export function getMemoryStats(): { decisions: number; learning: number; conversations: number; snapshots: number } {
  const db = _open();
  return {
    decisions: asRow<{ c: number }>(db.prepare(`SELECT COUNT(*) as c FROM agent_decisions`).get()).c,
    learning: asRow<{ c: number }>(db.prepare(`SELECT COUNT(*) as c FROM agent_learning`).get()).c,
    conversations: asRow<{ c: number }>(db.prepare(`SELECT COUNT(*) as c FROM conversations`).get()).c,
    snapshots: asRow<{ c: number }>(db.prepare(`SELECT COUNT(*) as c FROM snapshots`).get()).c,
  };
}

export function deleteThread(threadId: number): RunResult {
  const db = _open();
  return asRow<RunResult>(db.prepare(`DELETE FROM conversation_threads WHERE id = ?`).run(threadId));
}

// ── Jobs store (M111) ───────────────────────────────────────────────────────

export interface UpsertJobInput {
  id: string;
  name?: string;
  schedule?: string | null;
  command: string;
  cwd?: string | null;
  enabled?: boolean;
}

/**
 * Daftarkan job. Idempoten: id yang sama = update definisi, bukan row baru.
 * Job pertama Agent K lahir dari sini — satu row tanpa daemon yang nungguin.
 */
export function upsertJob({ id, name, schedule = null, command, cwd = null, enabled = true }: UpsertJobInput): JobRow {
  if (!id) throw new Error('upsertJob butuh id');
  if (!command) throw new Error('upsertJob butuh command');
  const db = _open();
  db.prepare(`
    INSERT INTO jobs (id, name, schedule, command, cwd, enabled)
    VALUES (@id, @name, @schedule, @command, @cwd, @enabled)
    ON CONFLICT(id) DO UPDATE SET
      name       = excluded.name,
      schedule   = excluded.schedule,
      command    = excluded.command,
      cwd        = excluded.cwd,
      enabled    = excluded.enabled,
      updated_at = datetime('now')
  `).run({
    id,
    name: name || id,
    schedule: schedule || null,
    command,
    cwd: cwd || null,
    enabled: enabled ? 1 : 0,
  });
  return asRow<JobRow>(db.prepare('SELECT * FROM jobs WHERE id = ?').get(id));
}

export function getJob(id: string): JobRow | undefined {
  return asRow<JobRow | undefined>(_open().prepare('SELECT * FROM jobs WHERE id = ?').get(id));
}

export function listJobs(): JobRow[] {
  return asRows<JobRow>(_open().prepare('SELECT * FROM jobs ORDER BY id ASC').all());
}

/**
 * Buka attempt baru untuk sebuah job.
 *
 * Nomor attempt dihitung di dalam INSERT (COALESCE(MAX)+1), bukan di JS —
 * supaya dua proses yang start barengan gak dapat nomor yang sama. Kalau
 * tetap tabrakan, UNIQUE(job_id, attempt_no) yang nolak, dan caller yang
 * gagal insert tahu bahwa run ini duplikat (harus baca attempt yang ada,
 * bukan bikin yang baru).
 */
/**
 * Buka attempt baru.
 *
 * @param slot Kunci jadwal ("2026-12-28T07:00", jam LOKAL mesin). Kalau diisi,
 *   UNIQUE(job_id, slot) menolak attempt kedua untuk slot yang sama — termasuk
 *   dari proses lain. Kalau null (run manual), tidak ada penguncian slot.
 *
 * @throws kalau slot itu sudah pernah dipakai job ini. Pemanggil yang harus
 *   menangkapnya dan menganggapnya "sudah jalan", bukan error.
 */
export function startAttempt(
  jobId: string,
  logPath: string | null = null,
  slot: string | null = null,
  ownerPid: number | null = null,
): JobAttemptRow {
  const db = _open();
  const job = getJob(jobId);
  if (!job) throw new Error(`job tidak dikenal: ${jobId}`);
  db.prepare(`
    INSERT INTO job_attempts (job_id, attempt_no, status, started_at, log_path, slot, pid, heartbeat_at)
    SELECT @jobId, COALESCE(MAX(attempt_no), 0) + 1, 'running', datetime('now'), @logPath, @slot, @pid, datetime('now')
    FROM job_attempts WHERE job_id = @jobId
  `).run({ jobId, logPath, slot, pid: ownerPid ?? null });
  return asRow<JobAttemptRow>(db.prepare(`
    SELECT * FROM job_attempts WHERE job_id = ? ORDER BY attempt_no DESC LIMIT 1
  `).get(jobId));
}

/**
 * Tutup attempt yang masih 'running' padahal prosesnya sudah tidak ada.
 *
 * Dipanggil saat scheduler start. Proses yang mati di tengah (mesin mati,
 * Termux dibunuh Android, SIGKILL) meninggalkan row 'running' selamanya. Itu
 * kebohongan yang sama kelasnya dengan "selesai palsu", cuma arahnya kebalik:
 * laporan bilang masih jalan padahal sudah tidak ada apa-apa.
 *
 * Tidak ada cara kita tahu exit code-nya, jadi ditulis null + alasan jelas —
 * bukan dikarang 0, bukan ditebak 1.
 */
export interface ReconcileOptions {
  /** Umur heartbeat yang dianggap basi. Default 3× tick scheduler (60 detik). */
  heartbeatTtlMs?: number;
  /** Override "pid ini masih hidup?" — dipakai test supaya tidak bergantung proses nyata. */
  isAlive?: (pid: number) => boolean;
  /** Waktu acuan. Default sekarang. */
  now?: () => number;
}

const DEFAULT_HEARTBEAT_TTL_MS = 60_000;

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM = prosesnya ada tapi bukan milik kita. Itu tetap "hidup".
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Tutup attempt yang masih 'running' padahal pemiliknya sudah tidak ada.
 *
 * Dipanggil saat scheduler start. Proses yang mati di tengah (mesin mati,
 * Termux dibunuh Android, SIGKILL) meninggalkan row 'running' selamanya. Itu
 * kebohongan yang sama kelasnya dengan "selesai palsu", cuma arahnya kebalik:
 * laporan bilang masih jalan padahal sudah tidak ada apa-apa.
 *
 * ATURAN KEPEMILIKAN (sejak daemon bisa jalan lebih dari satu):
 * attempt hanya ditutup kalau pemiliknya benar-benar hilang, yaitu PID-nya
 * sudah mati DAN heartbeat-nya basi. Kalau PID masih hidup, atau heartbeat-nya
 * masih segar, row itu MILIK proses lain yang sedang bekerja — menyentuhnya
 * berarti membunuh job yang sedang jalan dari jauh.
 *
 * Row lama tanpa PID (dibuat sebelum kolom ini ada) tidak punya cara untuk
 * dibuktikan hidup, jadi diperlakukan sebagai yatim — sama seperti perilaku
 * sebelumnya, tapi sekarang dengan alasan yang eksplisit.
 *
 * Tidak ada cara kita tahu exit code-nya, jadi ditulis null + alasan jelas —
 * bukan dikarang 0, bukan ditebak 1.
 */
export function reconcileStaleAttempts(
  reason: string = 'scheduler start: proses tidak lagi hidup',
  options: ReconcileOptions = {},
): JobAttemptRow[] {
  const db = _open();
  const ttl = options.heartbeatTtlMs ?? DEFAULT_HEARTBEAT_TTL_MS;
  const isAlive = options.isAlive ?? processAlive;
  const nowMs = options.now ? options.now() : Date.now();

  const stale = asRows<JobAttemptRow>(db.prepare(
    "SELECT * FROM job_attempts WHERE status = 'running'",
  ).all());

  const orphans = stale.filter((row) => {
    // 1. Pemiliknya masih hidup → bukan urusan kita.
    if (typeof row.pid === 'number' && isAlive(row.pid)) return false;
    // 2. PID tidak diketahui: tidak bisa dibuktikan hidup → yatim.
    if (row.pid === null || row.pid === undefined) return true;
    // 3. PID mati, tapi heartbeat masih segar → beri kesempatan satu putaran
    //    lagi. Proses bisa saja baru mati; menutup terlalu cepat bikin laporan
    //    "dibunuh" untuk job yang sebenarnya baru saja sukses.
    if (!row.heartbeat_at) return true;
    const beatMs = Date.parse(row.heartbeat_at.replace(' ', 'T') + 'Z');
    if (Number.isNaN(beatMs)) return true;
    return nowMs - beatMs > ttl;
  });

  for (const row of orphans) {
    db.prepare(`
      UPDATE job_attempts
         SET status = 'killed',
             exit_code = NULL,
             summary = COALESCE(summary, @reason),
             finished_at = datetime('now')
       WHERE id = @id AND status = 'running'
    `).run({ id: row.id, reason });
  }
  return orphans;
}

/**
 * Tulis detak pemilik attempt. Dipanggil berkala oleh scheduler/daemon.
 *
 * Kenapa perlu: reconcile memutuskan "pemiliknya masih ada atau tidak". PID saja
 * tidak cukup — PID bisa dipakai ulang proses lain setelah pemilik asli mati.
 * Heartbeat yang bergerak membuktikan ada yang benar-benar masih memegang row.
 *
 * Sengaja tidak menyentuh row yang sudah tidak 'running': attempt yang selesai
 * tidak boleh terlihat hidup lagi hanya karena heartbeat telat datang.
 */
export function heartbeatAttempt(jobId: string, attemptNo: number, ownerPid: number | null = process.pid): number {
  const res = _open().prepare(`
    UPDATE job_attempts
       SET heartbeat_at = datetime('now')
     WHERE job_id = @jobId AND attempt_no = @attemptNo AND status = 'running'
       AND (@pid IS NULL OR pid IS NULL OR pid = @pid)
  `).run({ jobId, attemptNo, pid: ownerPid ?? null });
  return Number(res.changes ?? 0);
}

/**
 * Segarkan heartbeat SEMUA attempt yang dipegang proses ini.
 *
 * Dipakai daemon: satu panggilan per interval, tidak perlu tahu attempt mana
 * yang sedang jalan. Yang penting buktinya bergerak — selama proses ini hidup
 * dan memanggilnya, reconcile dari proses lain tidak akan menyentuh row-nya.
 *
 * Return jumlah row yang tersegarkan (0 = tidak ada job jalan, itu normal).
 */
export function heartbeatOwnedAttempts(ownerPid: number = process.pid): number {
  const res = _open().prepare(`
    UPDATE job_attempts
       SET heartbeat_at = datetime('now')
     WHERE status = 'running' AND pid = ?
  `).run(ownerPid);
  return Number(res.changes ?? 0);
}

export interface FinishAttemptInput {
  jobId: string;
  attemptNo: number;
  status: JobAttemptStatus;
  /** Exit code dari hasil run. null = proses dibunuh / gak pernah kelar. */
  exitCode: number | null;
  summary?: string | null;
}

/**
 * Tutup attempt dengan hasil apa adanya.
 *
 * Aturan yang ditegakkan di sini, bukan di pemanggil: status 'succeeded'
 * WAJIB exit_code 0. Kalau enggak, insert ditolak. Ini yang bikin "selesai"
 * palsu gak bisa masuk DB walaupun ada try/catch yang salah tutup error.
 */
export function finishAttempt({ jobId, attemptNo, status, exitCode, summary = null }: FinishAttemptInput): JobAttemptRow {
  if (status === 'succeeded' && exitCode !== 0) {
    throw new Error(`attempt ${jobId}#${attemptNo} gak boleh 'succeeded' dengan exit code ${exitCode}`);
  }
  const db = _open();
  const res = db.prepare(`
    UPDATE job_attempts
       SET status = @status,
           exit_code = @exitCode,
           summary = @summary,
           finished_at = datetime('now')
     WHERE job_id = @jobId AND attempt_no = @attemptNo AND status = 'running'
  `).run({
    jobId,
    attemptNo,
    status,
    exitCode: exitCode === null || exitCode === undefined ? null : exitCode,
    summary: summary || null,
  });
  if (!res.changes) {
    // Row sudah bukan 'running': ditutup reconcile, atau attempt-nya tidak ada.
    // Menimpa row yang sudah ditutup bikin laporan bisa berubah dari "dibunuh"
    // jadi "sukses" setelah kejadian — audit trail yang bisa di-rewrite sama
    // saja tidak ada. Jadi ditolak, dengan isi row sekarang disebut jelas.
    const current = asRow<JobAttemptRow | undefined>(db.prepare(
      'SELECT * FROM job_attempts WHERE job_id = ? AND attempt_no = ?'
    ).get(jobId, attemptNo));
    if (!current) throw new Error(`attempt tidak ketemu: ${jobId}#${attemptNo}`);
    throw new Error(
      `attempt ${jobId}#${attemptNo} sudah ditutup sebagai '${current.status}' — tidak bisa diubah jadi '${status}'`,
    );
  }
  return asRow<JobAttemptRow>(db.prepare(
    'SELECT * FROM job_attempts WHERE job_id = ? AND attempt_no = ?'
  ).get(jobId, attemptNo));
}

export function getAttempts(jobId: string, limit: number = 10): JobAttemptRow[] {
  return asRows<JobAttemptRow>(_open().prepare(`
    SELECT * FROM job_attempts WHERE job_id = ? ORDER BY attempt_no DESC LIMIT ?
  `).all(jobId, limit));
}

/**
 * Simpan log path ke row attempt.
 *
 * Dipanggil SEGERA setelah attempt dibuka, sebelum proses jalan. Nomor attempt
 * baru diketahui dari hasil INSERT, jadi path-nya belum bisa ikut di INSERT
 * pertama — tapi kalau baru diisi saat attempt ditutup, attempt yang menggantung
 * (proses dibunuh, mesin mati) kehilangan satu-satunya petunjuk ke log-nya.
 * Diisi di awal, row yang masih 'running' pun tetap bisa ditelusuri.
 */
export function setAttemptLogPath(jobId: string, attemptNo: number, logPath: string): void {
  _open().prepare(`
    UPDATE job_attempts SET log_path = ? WHERE job_id = ? AND attempt_no = ?
  `).run(logPath, jobId, attemptNo);
}

export function getLatestAttempt(jobId: string): JobAttemptRow | undefined {
  return asRow<JobAttemptRow | undefined>(_open().prepare(`
    SELECT * FROM job_attempts WHERE job_id = ? ORDER BY attempt_no DESC LIMIT 1
  `).get(jobId));
}
