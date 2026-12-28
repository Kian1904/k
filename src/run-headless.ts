// src/run-headless.ts — `kian run --headless`: jalan satu task TANPA TTY,
// dengan exit code yang jujur.
//
// Aturan emas modul ini: exit 0 HANYA kalau journal task berakhir `completed`.
// Semua jalur lain (gagal, dibatalkan, loop mentok, timeout, watchdog no-progress,
// journal hilang) keluar non-zero dengan alasan eksplisit di stderr. Tidak ada
// jalur di mana kita keluar 0 karena "kayaknya beres".
//
// Exit code:
//   0  task selesai (journal terminal `completed`)
//   1  task gagal / dibatalkan / no-progress (alasan dicetak)
//   2  argumen salah (bukan kegagalan task — tidak ada task yang jalan)
// 124  timeout (kelas sendiri, konvensi GNU timeout) — supaya job runner bisa
//      bedain "kerjaan gagal" dari "belum pernah kelar", dan retry gak muter
//      di request yang sama
//
// UI task (print/printBlock dari run-task) diarahkan ke stderr supaya stdout
// tetap bersih: satu payload ringkas (teks atau --json) yang bisa diparse job.
import fs from 'node:fs';
import path from 'node:path';

import { runTask } from './run-task.ts';
import { discoverTools } from '../mcp/client.js';
import { setUiSink } from './ui.js';
import { decide, normalizeMode, MODES } from './modes.js';
import {
  TASK_STATUS,
  defaultJournalDir,
  taskPath,
  readJournal,
  replayJournal,
  isTerminalStatus,
  type JournalEntry,
} from './task-journal.ts';
import {
  upsertJob,
  startAttempt,
  finishAttempt,
  setAttemptLogPath,
  type JobAttemptStatus,
} from './db.ts';
import { attemptLogPath } from './core/jobs.ts';

/**
 * Exit code timeout — konvensi GNU `timeout(1)`. Beda dari 1 supaya pemanggil
 * bisa membedakan "task gagal" dari "task belum pernah kelar".
 */
export const EXIT_TIMEOUT = 124;

/** Batas default: 15 menit total, 5 menit tanpa satu aksi pun. */
const DEFAULT_TIMEOUT_S = 900;
const DEFAULT_NO_PROGRESS_S = 300;

export interface HeadlessOptions {
  instruction: string;
  timeoutSec: number;
  noProgressSec: number;
  mode: string;
  json: boolean;
  cwd: string | null;
  journalDir: string | null;
  help: boolean;
  jobId: string | null;
  jobName: string | null;
  jobSchedule: string | null;
}

export interface HeadlessResult {
  exitCode: number;
  ok: boolean;
  reason: string;
  status: string | null;
  taskId: string;
  journalPath: string;
  actions: number;
  verified: number;
  durationMs: number;
  /** Terisi kalau run ini tercatat di job journal (`--job`). */
  jobId?: string | null;
  attemptNo?: number | null;
  attemptStatus?: JobAttemptStatus | null;
}

function usage(): string {
  return [
    'kian run --headless — jalankan satu task tanpa TTY, exit code jujur',
    '',
    'Pakai:',
    '  kian run --headless "<instruksi>" [opsi]',
    '  kian run --headless --task "<instruksi>" [opsi]',
    '  kian run --headless --job <id> [opsi]   (tercatat di job journal)',
    '',
    'Opsi:',
    `  --task, -t <teks>       instruksi task (atau kirim sebagai argumen biasa)`,
    `  --timeout <detik>       batas total wall-clock (default ${DEFAULT_TIMEOUT_S})`,
    `  --no-progress <detik>   batas tanpa aksi baru (default ${DEFAULT_NO_PROGRESS_S})`,
    `  --mode <safe|wellwell|yolo>  kebijakan approval (default safe)`,
    '  --cwd <dir>             direktori kerja task (default: cwd sekarang)',
    '  --journal-dir <dir>     folder journal (default: ~/.kian_data/tasks)',
    '  --job <id>              catat attempt ke tabel jobs + job_attempts',
    '  --job-name <nama>       nama job (default: id)',
    '  --job-schedule <cron>   jadwal job (belum di-enforce, dicatat saja)',
    '  --json                  cetak satu payload JSON ke stdout',
    '  --help, -h              tampil bantuan ini',
    '',
    'Exit code:',
    '  0    task selesai (journal terminal "completed")',
    '  1    gagal / dibatalkan / tanpa progres — alasan di stderr',
    '  2    argumen salah / cwd tidak ada (tidak ada task yang dijalankan)',
    '  124  timeout — kelas sendiri, bukan kegagalan biasa',
    '',
    'Catatan: di headless tidak ada manusia untuk approve. Aksi yang butuh',
    'approval DITOLAK dan dicatat, kecuali mode (>= wellwell) mengizinkannya.',
  ].join('\n');
}

/** Parse argv `kian run [--headless] ...`. Mengembalikan error string kalau salah. */
export function parseHeadlessArgs(argv: string[]): { opts: HeadlessOptions; error: string | null } {
  const opts: HeadlessOptions = {
    instruction: '',
    timeoutSec: DEFAULT_TIMEOUT_S,
    noProgressSec: DEFAULT_NO_PROGRESS_S,
    mode: MODES.SAFE,
    json: false,
    cwd: null,
    journalDir: null,
    help: false,
    jobId: null,
    jobName: null,
    jobSchedule: null,
  };
  const words: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '--help':
      case '-h':
        opts.help = true;
        break;
      case '--headless':
        // sudah implisit (subcommand ini headless); diterima supaya
        // `kian run --headless "..."` jalan apa adanya.
        break;
      case '--json':
        opts.json = true;
        break;
      case '--task':
      case '-t': {
        const next = argv[++i];
        if (next === undefined) return { opts, error: `${arg} butuh teks instruksi` };
        opts.instruction = opts.instruction ? `${opts.instruction} ${next}` : next;
        break;
      }
      case '--timeout':
      case '--no-progress': {
        const next = argv[++i];
        const num = Number(next);
        if (!Number.isFinite(num) || num <= 0) {
          return { opts, error: `${arg} butuh angka detik > 0 (dapat: ${next ?? 'kosong'})` };
        }
        if (arg === '--timeout') opts.timeoutSec = Math.floor(num);
        else opts.noProgressSec = Math.floor(num);
        break;
      }
      case '--mode': {
        const next = argv[++i];
        const mode = normalizeMode(next);
        if (!mode) return { opts, error: `--mode tidak dikenal: ${next ?? 'kosong'} (pakai safe|wellwell|yolo)` };
        opts.mode = mode;
        break;
      }
      case '--cwd': {
        const next = argv[++i];
        if (!next) return { opts, error: '--cwd butuh path' };
        opts.cwd = next;
        break;
      }
      case '--journal-dir': {
        const next = argv[++i];
        if (!next) return { opts, error: '--journal-dir butuh path' };
        opts.journalDir = next;
        break;
      }
      case '--job': {
        const next = argv[++i];
        if (!next) return { opts, error: '--job butuh id' };
        opts.jobId = next;
        break;
      }
      case '--job-name': {
        const next = argv[++i];
        if (!next) return { opts, error: '--job-name butuh nama' };
        opts.jobName = next;
        break;
      }
      case '--job-schedule': {
        const next = argv[++i];
        if (!next) return { opts, error: '--job-schedule butuh ekspresi' };
        opts.jobSchedule = next;
        break;
      }
      default:
        if (arg.startsWith('--')) return { opts, error: `opsi tidak dikenal: ${arg}` };
        words.push(arg);
        break;
    }
  }

  if (!opts.instruction.trim() && words.length > 0) opts.instruction = words.join(' ');
  if (opts.help) return { opts, error: null };
  if (!opts.instruction.trim()) return { opts, error: 'instruksi task kosong' };
  return { opts, error: null };
}

/**
 * Tambah satu entry status ke journal dari luar runTask (watchdog). Dipakai
 * saat proses harus keluar sementara loop task masih menggantung.
 */
function appendStatusRaw(journalPath: string, status: string, reason: string): void {
  try {
    const lastSeq = readJournal(journalPath).reduce((max, e) => Math.max(max, Number(e.seq) || 0), 0);
    const entry: JournalEntry = {
      seq: lastSeq + 1,
      at: new Date().toISOString(),
      type: 'status',
      status,
      reason,
    };
    fs.mkdirSync(path.dirname(journalPath), { recursive: true });
    fs.appendFileSync(journalPath, `${JSON.stringify(entry)}\n`);
  } catch {
    // Journal gagal tulis tidak boleh mengubah exit code yang sudah diputuskan.
  }
}

/**
 * Jalankan satu task headless. Mengembalikan hasil; TIDAK memanggil
 * process.exit supaya bisa diuji. Caller (`kian run`) yang memutuskan.
 *
 * Catatan: watchdog timeout memang memanggil process.exit(1) karena loop
 * task yang menggantung tidak bisa di-cancel kooperatif kalau model/DNS nge-hang.
 */
export async function runHeadless(opts: HeadlessOptions): Promise<HeadlessResult> {
  const started = Date.now();
  const taskId = `run-${started}-${process.pid}`;
  const journalDir = opts.journalDir ?? defaultJournalDir();
  const journalPath = taskPath(journalDir, taskId);

  // cwd yang tidak ada = argumen salah, bukan kegagalan task. Keluar 2 SEBELUM
  // ada attempt yang dibuka, supaya job journal tidak mencatat "failed" untuk
  // masalah konfigurasi.
  if (opts.cwd) {
    const resolved = path.resolve(opts.cwd);
    if (!fs.existsSync(resolved)) {
      return fail('cwd tidak ada: ' + resolved, null, taskId, journalPath, started, 2);
    }
    process.chdir(resolved);
  }

  // Job journal: satu attempt per run, exit code = angka dari hasil run.
  // Dibuka SEBELUM task jalan dan ditutup SESUDAH log/status ditulis, jadi
  // kalau proses mati di tengah, row-nya tetap kelihatan "running" — bukan
  // "succeeded" palsu.
  let attemptNo: number | null = null;
  let attemptStatus: JobAttemptStatus | null = null;
  // Log attempt: jejak audit yang harus ada di disk DAN ditunjuk row DB.
  // Sebelumnya runTask menulis journal (jsonl), tapi log attempt job tidak
  // pernah dibuat — jadi log_path selalu null.
  let attemptLog: string | null = null;
  const logAttempt = (line: string): void => {
    if (!attemptLog) return;
    try { fs.appendFileSync(attemptLog, `${line}\n`); } catch { /* log gagal bukan alasan gagal task */ }
  };
  const closeAttempt = (status: JobAttemptStatus, exitCode: number | null, summary: string): void => {
    if (attemptNo === null || !opts.jobId) return;
    try {
      // log_path sudah dipersist saat attempt dibuka (setAttemptLogPath), jadi
      // di sini cukup menutup row — bukan mengisi path di akhir, karena attempt
      // yang menggantung tidak pernah sampai ke sini.
      finishAttempt({
        jobId: opts.jobId,
        attemptNo,
        status,
        exitCode,
        summary: summary.slice(0, 4000),
      });
      attemptStatus = status;
    } catch (err) {
      // DB gagal bukan alasan untuk bohong soal exit code.
      process.stderr.write(`[warn] gagal menutup attempt: ${(err as Error).message}\n`);
    }
  };

  if (opts.jobId) {
    const slot = process.env.KIAN_JOB_SLOT || null;
    try {
      upsertJob({
        id: opts.jobId,
        name: opts.jobName ?? opts.jobId,
        schedule: opts.jobSchedule,
        command: `kian run --headless --task ${JSON.stringify(opts.instruction)}`,
        cwd: opts.cwd ?? process.cwd(),
      });
      attemptNo = startAttempt(opts.jobId, null, slot, process.pid).attempt_no;
      try { fs.mkdirSync(journalDir, { recursive: true }); } catch { /* sudah ada */ }
      attemptLog = attemptLogPath(journalDir, opts.jobId, attemptNo);
      // Persist SEGERA, sebelum task jalan: attempt yang menggantung harus tetap
      // bisa ditelusuri ke log-nya dari DB saja.
      setAttemptLogPath(opts.jobId, attemptNo, attemptLog);
      process.stderr.write(`[job] ${opts.jobId} attempt #${attemptNo}\n`);
    } catch (err) {
      // Kalau yang gagal adalah klaim SLOT (UNIQUE), jangan lanjut jalan:
      // artinya jadwal ini sudah diklaim proses lain. Melanjutkan berarti dua
      // eksekusi untuk satu slot — persis yang mau dicegah.
      if (slot && /UNIQUE|constraint/i.test((err as Error).message)) {
        process.stderr.write(`[job] slot ${slot} sudah diklaim — dilewati\n`);
        return {
          // 2 = "tidak ada task yang jalan" (kelas yang sama dengan argumen
          // salah). BUKAN 0: keluar 0 di sini berarti melapor sukses untuk
          // pekerjaan yang tidak pernah dikerjakan.
          exitCode: 2, ok: false, reason: `slot ${slot} sudah diklaim`, status: 'completed',
          taskId, journalPath, actions: 0, verified: 0, durationMs: Date.now() - started,
          jobId: opts.jobId, attemptNo: null, attemptStatus: null,
        };
      }
      // Job journal opsional: kalau DB rusak, task tetap harus jalan dan
      // exit code-nya tetap jujur.
      process.stderr.write(`[warn] job journal tidak aktif: ${(err as Error).message}\n`);
      attemptNo = null;
    }
  }

  // runTask/ createTaskContext membaca env ini untuk memakai taskId + folder
  // journal yang kita tahu persis — tanpa ini kita tidak bisa membaca balik
  // status terminal task yang baru saja jalan.
  process.env.KIAN_TASK_ID = taskId;
  process.env.KIAN_JOURNAL_DIR = journalDir;
  process.env.KIAN_TASK_SOURCE = 'programmatic';

  // Semua output UI task → stderr. stdout cuma payload akhir. Baris yang sama
  // juga masuk log attempt (kalau ada), supaya log itu rekaman nyata jalannya
  // task — bukan file kosong yang cuma ditunjuk DB.
  setUiSink((kind: string, text: string) => {
    process.stderr.write(`[${kind}] ${text}\n`);
    logAttempt(`${new Date().toISOString()} [${kind}] ${text}`);
  });

  let lastActionAt = Date.now();
  let actionCount = 0;
  let aborted: string | null = null;

  let watchdog: NodeJS.Timeout | null = null;
  let totalTimer: NodeJS.Timeout | null = null;

  const stopTimers = () => {
    if (watchdog) clearInterval(watchdog);
    if (totalTimer) clearTimeout(totalTimer);
    watchdog = null;
    totalTimer = null;
  };

  // Satu jalur keluar non-zero untuk watchdog: catat alasan ke journal,
  // tutup attempt, cetak alasan, keluar. Timeout punya kelas sendiri (124 +
  // status 'timeout') supaya pemanggil bisa bedain "gagal" dari "belum pernah
  // kelar" — retry di request yang belum selesai cuma buang waktu.
  const abort = (reason: string, exitCode: number = 1, status: JobAttemptStatus = 'failed'): void => {
    if (aborted) return;
    aborted = reason;
    appendStatusRaw(journalPath, TASK_STATUS.FAILED, reason);
    logAttempt(`${new Date().toISOString()} [abort] ${reason} (exit ${exitCode}, status ${status})`);
    stopTimers();
    // Journal ditulis dan di-flush SEBELUM proses dibunuh.
    closeAttempt(status, exitCode, reason);
    process.stderr.write(`[error] ${reason}\n`);
    const payload = {
      ok: false,
      exitCode,
      reason,
      status: TASK_STATUS.FAILED,
      attemptStatus: status,
      taskId,
      journal: journalPath,
      actions: actionCount,
      durationMs: Date.now() - started,
      jobId: opts.jobId ?? null,
      attemptNo,
    };
    if (opts.json) process.stdout.write(`${JSON.stringify(payload)}\n`);
    else process.stdout.write(`Task GAGAL: ${reason}\n`);
    process.exit(exitCode);
  };

  // Headless tidak punya manusia. Aksi yang butuh approval → tolak, catat.
  // Mode yolo/wellwell tetap menghormati tabel keputusan yang sama dengan REPL.
  const askApproval = async (label: string, { forceAsk = false }: { forceAsk?: boolean } = {}) => {
    const destructive = forceAsk || ['delete', 'rename', 'move', 'remove'].includes(String(label).toLowerCase());
    const verdict = decide(opts.mode, { action: label, isDestructive: destructive });
    if (verdict.auto) {
      process.stderr.write(`[auto] ${label} auto-approved (mode: ${opts.mode})\n`);
      return { approved: true, condition: null };
    }
    process.stderr.write(`[denied] ${label} butuh approval — headless tidak ada user (pakai --mode)\n`);
    return { approved: false, condition: null };
  };

  totalTimer = setTimeout(
    () => abort(`timeout: task melewati ${opts.timeoutSec}s`, EXIT_TIMEOUT, 'timeout'),
    opts.timeoutSec * 1000,
  );
  watchdog = setInterval(() => {
    const idle = Date.now() - lastActionAt;
    if (idle > opts.noProgressSec * 1000) {
      abort(`no-progress: tidak ada aksi baru selama ${Math.round(idle / 1000)}s (batas ${opts.noProgressSec}s)`);
    }
  }, 2000);

  let summary = '';
  let thrown: Error | null = null;
  try {
    const tools = await discoverTools().catch(() => []);
    summary = await runTask(
      opts.instruction,
      null,
      tools,
      null,
      null,
      null,
      () => {
        actionCount++;
        lastActionAt = Date.now();
      },
      () => false,
      askApproval as never,
      null
    );
  } catch (err) {
    thrown = err as Error;
  }

  stopTimers();
  if (aborted) {
    // abort() sudah keluar; baris ini cuma jaring kalau exit di-stub di test.
    return fail(String(aborted), null, taskId, journalPath, started);
  }

  const entries = readJournal(journalPath);
  const state = replayJournal(entries);
  let status = state.status ?? null;

  // runTask punya beberapa jalur `return` (policy block, approval ditolak,
  // model ngaco berkali-kali) yang TIDAK menulis status terminal. Di headless
  // itu bukan "beres" — catat FAILED dengan alasan dari pesan yang dikembalikan.
  if (thrown) {
    const reason = `exception: ${thrown.message}`;
    appendStatusRaw(journalPath, TASK_STATUS.FAILED, reason);
    status = TASK_STATUS.FAILED;
    summary = summary || reason;
  } else if (!isTerminalStatus(status ?? undefined)) {
    const reason = firstLine(summary) || 'task berhenti tanpa status terminal';
    appendStatusRaw(journalPath, TASK_STATUS.FAILED, reason);
    status = TASK_STATUS.FAILED;
  }

  const ok = status === TASK_STATUS.COMPLETED;
  const reason = ok ? 'completed' : (firstLine(summary) || `status ${status ?? 'unknown'}`);
  // Exit code diturunkan dari status journal, bukan dari jalur return:
  // 0 hanya kalau journal benar-benar terminal `completed`.
  const exitCode = ok ? 0 : 1;
  logAttempt(`${new Date().toISOString()} [result] ${ok ? 'SELESAI' : 'GAGAL'}: ${reason} (exit ${exitCode})`);
  const result: HeadlessResult = {
    exitCode,
    ok,
    reason,
    status,
    taskId,
    journalPath,
    actions: state.actions.length,
    verified: state.verifiedCount,
    durationMs: Date.now() - started,
    jobId: opts.jobId ?? null,
    attemptNo,
    attemptStatus: null,
  };
  // Attempt ditutup dengan status turunan exit code — `finishAttempt` menolak
  // 'succeeded' kalau exit code bukan 0, jadi "selesai palsu" gak bisa masuk DB.
  closeAttempt(exitCode === 0 ? 'succeeded' : 'failed', exitCode, reason);
  result.attemptStatus = attemptStatus;
  return result;
}

function firstLine(text: string | null | undefined): string {
  const line = String(text ?? '').split('\n').find(l => l.trim());
  return line ? line.trim() : '';
}

function fail(
  reason: string,
  status: string | null,
  taskId: string,
  journalPath: string,
  started: number,
  exitCode: number = 1,
): HeadlessResult {
  return {
    exitCode,
    ok: false,
    reason,
    status,
    taskId,
    journalPath,
    actions: 0,
    verified: 0,
    durationMs: Date.now() - started,
  };
}

/** Entry point CLI: `kian run ...`. Mengembalikan exit code (tanpa process.exit). */
export async function runCli(argv: string[]): Promise<number> {
  const { opts, error } = parseHeadlessArgs(argv);
  if (error) {
    process.stderr.write(`kian run: ${error}\n\n${usage()}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  const result = await runHeadless(opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else {
    process.stdout.write(`${result.ok ? 'SELESAI' : 'GAGAL'}: ${result.reason}\n`);
  }
  return result.exitCode;
}
