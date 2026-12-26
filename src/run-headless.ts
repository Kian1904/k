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
//   1  task gagal / dibatalkan / timeout / no-progress (alasan dicetak)
//   2  argumen salah (bukan kegagalan task — tidak ada task yang jalan)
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
}

function usage(): string {
  return [
    'kian run --headless — jalankan satu task tanpa TTY, exit code jujur',
    '',
    'Pakai:',
    '  kian run --headless "<instruksi>" [opsi]',
    '  kian run --headless --task "<instruksi>" [opsi]',
    '',
    'Opsi:',
    `  --task, -t <teks>       instruksi task (atau kirim sebagai argumen biasa)`,
    `  --timeout <detik>       batas total wall-clock (default ${DEFAULT_TIMEOUT_S})`,
    `  --no-progress <detik>   batas tanpa aksi baru (default ${DEFAULT_NO_PROGRESS_S})`,
    `  --mode <safe|wellwell|yolo>  kebijakan approval (default safe)`,
    '  --cwd <dir>             direktori kerja task (default: cwd sekarang)',
    '  --journal-dir <dir>     folder journal (default: ~/.kian_data/tasks)',
    '  --json                  cetak satu payload JSON ke stdout',
    '  --help, -h              tampil bantuan ini',
    '',
    'Exit code:',
    '  0  task selesai (journal terminal "completed")',
    '  1  gagal / dibatalkan / timeout / tanpa progres — alasan di stderr',
    '  2  argumen salah (tidak ada task yang dijalankan)',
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

  if (opts.cwd) {
    const resolved = path.resolve(opts.cwd);
    if (!fs.existsSync(resolved)) {
      return fail('cwd tidak ada: ' + resolved, null, taskId, journalPath, started);
    }
    process.chdir(resolved);
  }

  // runTask/ createTaskContext membaca env ini untuk memakai taskId + folder
  // journal yang kita tahu persis — tanpa ini kita tidak bisa membaca balik
  // status terminal task yang baru saja jalan.
  process.env.KIAN_TASK_ID = taskId;
  process.env.KIAN_JOURNAL_DIR = journalDir;
  process.env.KIAN_TASK_SOURCE = 'programmatic';

  // Semua output UI task → stderr. stdout cuma payload akhir.
  setUiSink((kind: string, text: string) => {
    process.stderr.write(`[${kind}] ${text}\n`);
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
  // cetak alasan, keluar 1. Tidak ada status "selesai" yang dipalsukan.
  const abort = (reason: string): void => {
    if (aborted) return;
    aborted = reason;
    appendStatusRaw(journalPath, TASK_STATUS.FAILED, reason);
    stopTimers();
    process.stderr.write(`[error] ${reason}\n`);
    const payload = {
      ok: false,
      exitCode: 1,
      reason,
      status: TASK_STATUS.FAILED,
      taskId,
      journal: journalPath,
      actions: actionCount,
      durationMs: Date.now() - started,
    };
    if (opts.json) process.stdout.write(`${JSON.stringify(payload)}\n`);
    else process.stdout.write(`Task GAGAL: ${reason}\n`);
    process.exit(1);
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

  totalTimer = setTimeout(() => abort(`timeout: task melewati ${opts.timeoutSec}s`), opts.timeoutSec * 1000);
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
  const result: HeadlessResult = {
    exitCode: ok ? 0 : 1,
    ok,
    reason,
    status,
    taskId,
    journalPath,
    actions: state.actions.length,
    verified: state.verifiedCount,
    durationMs: Date.now() - started,
  };
  return result;
}

function firstLine(text: string | null | undefined): string {
  const line = String(text ?? '').split('\n').find(l => l.trim());
  return line ? line.trim() : '';
}

function fail(reason: string, status: string | null, taskId: string, journalPath: string, started: number): HeadlessResult {
  return {
    exitCode: 1,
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
