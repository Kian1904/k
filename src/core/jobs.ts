// M111: job runner minimal — satu attempt, satu exit code jujur.
//
// Kenapa modul ini ada, padahal tabelnya udah di db.ts:
// exit code itu milik PROSES, bukan milik kode yang manggil proses. Kalau
// angka yang dicatat berasal dari `try { ... } catch { exitCode = 0 }`, semua
// kegagalan bakal kelihatan sukses. Jadi di sini exit code diambil langsung
// dari hasil spawn (code / signal), dan status di DB diturunkan dari angka
// itu — bukan sebaliknya.
//
// Belum ada daemon di sini. Ini cuma: bikin row, jalanin satu perintah,
// tutup row. Penjadwalan nyusul sesudah ada data 2-3 pagi.
//
// Written by K' + theo (agent)

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultJournalDir } from '../task-journal.ts';
import {
  getJob,
  getLatestAttempt,
  startAttempt,
  finishAttempt,
  setAttemptLogPath,
  upsertJob,
  type JobAttemptRow,
  type JobRow,
  type UpsertJobInput,
} from '../db.ts';

/** Exit code konvensi timeout (dipakai GNU timeout). */
export const EXIT_TIMEOUT = 124;

/**
 * Lokasi repo, diturunkan dari modul ini — BUKAN dari `process.cwd()`.
 *
 * `spawn` di bawah menjalankan proses di `job.cwd`, yang memang boleh beda dari
 * root repo (itu inti fitur cwd). Kalau path `bin/kian` dihitung dari cwd
 * pemanggil, maka job dengan cwd lain akan mencari `bin/kian` di folder yang
 * salah: node gagal load modul, keluar 1 sebelum satu attempt pun dibuka —
 * job kelihatan "tidak pernah jalan", bukan "gagal". `import.meta.url` selalu
 * menunjuk file ini, jadi path-nya benar dari mana pun job dijalankan.
 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Loader TypeScript dengan path ABSOLUT.
 *
 * `--import tsx` pakai specifier bare, dan specifier bare di-resolve relatif ke
 * cwd proses — bukan ke repo. Di job dengan cwd lain, node gagal menemukan
 * paketnya dan mati sebelum attempt dibuka. `bin/tsx-register.mjs` sudah
 * disiapkan repo ini untuk persis kasus itu (komentarnya menyebut test yang
 * spawn dengan cwd di folder temp), jadi kita pakai jalur yang sama.
 */
const TSX_REGISTER = path.join(REPO_ROOT, 'bin', 'tsx-register.mjs');

/**
 * `--import` di Windows menolak path mentah (`C:\...`) — Node memperlakukannya
 * sebagai specifier, bukan file. Harus URL `file://`. `bin/kian` sudah pakai
 * `pathToFileURL()` untuk alasan yang sama; ini kasus yang sama, di argumen
 * berbeda, dan cuma kelihatan di Windows.
 */
const TSX_REGISTER_URL = pathToFileURL(TSX_REGISTER).href;

/**
 * Perintah yang dijalankan sebuah job.
 *
 * Job sekarang menyimpan INSTRUKSI task, bukan perintah shell. Alasannya satu:
 * `kian run --headless` sudah punya kontrak exit code + journal sendiri. Kalau
 * job runner spawn shell sendiri, dia melewati kontrak itu — task jalan, tapi
 * journal-nya kosong, dan "exit 0 hanya kalau journal completed" jadi tidak
 * berlaku untuk job. Satu jalur, bukan dua.
 *
 * Format lama (perintah shell bebas) tetap diterima supaya row yang sudah
 * terlanjur ada tidak rusak: kalau command-nya bukan `kian run ...`, dia
 * dijalankan apa adanya lewat shell seperti sebelumnya.
 */
export function parseJobCommand(command: string): { instruction: string } | { shellCommand: string } {
  const trimmed = String(command || '').trim();
  const m = /^(?:kian|k)\s+run\b([\s\S]*)$/.exec(trimmed);
  if (!m) return { shellCommand: trimmed };
  const rest = m[1] || '';
  const task = /(?:--task|-t)\s+(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(rest);
  if (task) return { instruction: task[1] ?? task[2] ?? task[3] ?? '' };
  // `kian run --headless "instruksi"` — ambil kata yang bukan flag.
  const words = rest.split(/\s+/).filter(w => w && !w.startsWith('--'));
  // Buang kutip pembungkus kalau instruksinya dikutip utuh.
  const joined = words.join(' ');
  const quoted = /^(["'])([\s\S]*)\1$/.exec(joined);
  return { instruction: quoted ? quoted[2] : joined };
}

/**
 * Kelas hasil satu attempt.
 *
 * 'timeout' artinya SATU hal: watchdog kita sendiri yang menghentikan proses
 * karena lewat batas waktu. Proses yang mati karena signal dari luar (SIGTERM
 * operator, SIGKILL OOM killer, Android mematikan Termux) ditandai 'killed' —
 * itu bukan timeout, dan mencatatnya sebagai timeout bikin statistik retry
 * bohong: run yang dibunuh manusia bakal kelihatan seperti kerjaan yang terlalu
 * lama, lalu di-retry dengan asumsi yang salah.
 */
export type ExitClass = 'success' | 'failed' | 'timeout' | 'killed';

/**
 * Klasifikasikan hasil proses. Satu fungsi, satu tempat — supaya gak ada jalur
 * lain yang bisa nyebut 'succeeded' tanpa exit 0, atau nyebut 'timeout' untuk
 * proses yang sebenarnya dibunuh dari luar.
 *
 * @param watchdogFired true kalau watchdog kitalah yang mengirim signal.
 */
export function classifyExit(
  exitCode: number | null,
  signal: string | null = null,
  watchdogFired = false,
): ExitClass {
  if (watchdogFired || exitCode === EXIT_TIMEOUT) return 'timeout';
  // Tanpa exit code = proses berhenti karena signal, bukan karena kode keluar.
  // Asalnya bisa dari luar (operator / OOM / OS), bukan dari watchdog kita.
  if (exitCode === null && signal !== null) return 'killed';
  return exitCode === 0 ? 'success' : 'failed';
}

/** Alias lama: status DB diturunkan dari kelas exit. */
export function statusFromExit(
  exitCode: number | null,
  signal: string | null = null,
  watchdogFired = false,
): 'succeeded' | 'failed' | 'timeout' | 'killed' {
  switch (classifyExit(exitCode, signal, watchdogFired)) {
    case 'success': return 'succeeded';
    case 'timeout': return 'timeout';
    case 'killed': return 'killed';
    default: return 'failed';
  }
}

export interface RunJobOptions {
  /** Batas waktu; lewat dari ini proses dibunuh dan dicatat timeout. */
  timeoutMs?: number;
  /** Batas jumlah byte output yang disimpan di ringkasan. */
  maxSummaryBytes?: number;
  /** Folder log per attempt. Default: ~/.kian_data/tasks. */
  logDir?: string;
  /**
   * Dipanggil begitu proses anak hidup. Dipakai pemanggil yang perlu bisa
   * menghentikan job yang sedang jalan (tombol stop di daemon nanti) — tanpa
   * ini, satu-satunya cara berhenti adalah menunggu timeout.
   */
  onSpawn?: (info: { pid: number | null; kill: (signal?: NodeJS.Signals) => void }) => void;
  /**
   * Kunci slot jadwal ("2026-12-28T07:00", jam lokal). Kalau diisi, attempt
   * diklaim untuk slot itu dan UNIQUE(job_id, slot) menolak klaim kedua —
   * termasuk dari proses scheduler lain.
   */
  slot?: string | null;
}

export interface RunJobResult {
  job: JobRow;
  attempt: JobAttemptRow;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  logPath: string | null;
  summary: string;
}

const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_SUMMARY_BYTES = 4000;

/**
 * Kirim signal ke seluruh process group, bukan cuma ke shell.
 *
 * `shell: true` bikin perintah jalan di bawah /bin/sh. Kalau yang dibunuh cuma
 * shell-nya, anak-anaknya (sleep, node, test runner) tetap hidup, tetap pegang
 * stdout, dan event 'close' gak pernah nyala — timeout 400ms bisa makan 10
 * detik dan log-nya gak pernah ke-flush. Karena itu spawn pakai `detached`,
 * dan signal dikirim ke -pid (group).
 */
function signalTree(child: { pid?: number; kill: (sig: NodeJS.Signals) => boolean }, sig: NodeJS.Signals): void {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    try { child.kill(sig); } catch { /* sudah mati */ }
    return;
  }
  try { process.kill(-child.pid, sig); } catch {
    try { child.kill(sig); } catch { /* sudah mati */ }
  }
}

export function attemptLogPath(logDir: string, jobId: string, attemptNo: number): string {
  const safe = String(jobId).replace(/[^A-Za-z0-9._-]/g, '_');
  return path.join(logDir, `${safe}.${attemptNo}.log`);
}

/**
 * Jalankan satu attempt untuk job yang sudah terdaftar.
 *
 * Kontrak:
 * - exit code 0            → status 'succeeded'
 * - exit code ≠ 0          → status 'failed'
 * - dibunuh karena timeout → status 'timeout', exit code 124
 * - proses mati kena signal → status 'killed' (bukan timeout: itu signal dari luar)
 * - command gak ketemu     → status 'failed', exit code dari shell (lihat catatan)
 *
 * Catatan soal command yang gak ada: kita spawn lewat shell (`shell: true`), jadi
 * yang gagal adalah shell-nya, bukan spawn-nya. Event 'error' + ENOENT TIDAK
 * pernah nyala di jalur ini — terbukti dari probe: `shell: false` memicu ENOENT,
 * `shell: true` tidak, dan cuma keluar code 127 dari /bin/sh. Di Windows cmd.exe
 * memberi angka lain (1). Karena itu exit code untuk "command tidak ditemukan"
 * TIDAK dijanjikan angka tertentu lintas OS — yang dijanjikan hanya: non-zero,
 * dan status 'failed'. Handler ENOENT di bawah tetap ada untuk kasus shell-nya
 * sendiri yang hilang (mis. image minim tanpa /bin/sh).
 *
 * Log ditulis dan di-flush SEBELUM row ditutup, jadi kalau proses mati di
 * tengah jalan, jejaknya udah ada di disk.
 */
export async function runJobOnce(jobId: string, options: RunJobOptions = {}): Promise<RunJobResult> {
  const job = getJob(jobId);
  if (!job) throw new Error(`job tidak dikenal: ${jobId}`);

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxSummaryBytes = options.maxSummaryBytes ?? DEFAULT_SUMMARY_BYTES;
  const logDir = options.logDir || defaultJournalDir();
  fs.mkdirSync(logDir, { recursive: true });

  // Satu jalur: kalau job mendefinisikan instruksi (bukan perintah shell bebas),
  // jalankan lewat `runHeadless` supaya journal task + kontrak exit code ikut.
  const parsed = parseJobCommand(job.command);
  if ('instruction' in parsed) {
    return runJobViaHeadless(job, parsed.instruction, {
      timeoutMs,
      maxSummaryBytes,
      logDir,
      onSpawn: options.onSpawn,
      slot: options.slot ?? null,
    });
  }

  // Nomor attempt harus diketahui SEBELUM proses jalan (buat nama log), jadi
  // row dibuka dulu, baru log path-nya diisi.
  const opened = startAttempt(jobId, null, options.slot ?? null, process.pid);
  const logPath = attemptLogPath(logDir, job.id, opened.attempt_no);
  // Persist ke row SEKARANG, bukan cuma ditempel ke objek return: attempt yang
  // menggantung (mesin mati, proses dibunuh) tetap harus bisa ditelusuri ke
  // log-nya dari DB saja.
  setAttemptLogPath(jobId, opened.attempt_no, logPath);
  const logStream = fs.createWriteStream(logPath, { flags: 'a' });

  let chunks: Buffer[] = [];
  let timedOut = false;
  // Terpisah dari `signal` hasil proses: signal bisa datang dari luar, dan
  // hanya watchdog kita yang boleh menghasilkan status 'timeout'.
  let watchdogFired = false;

  const writeLog = (buf: Buffer): void => {
    logStream.write(buf);
    if (chunks.reduce((n, c) => n + c.length, 0) < maxSummaryBytes) chunks.push(buf);
  };

  const child = spawn(job.command, {
    shell: true,
    cwd: job.cwd || process.cwd(),
    env: { ...process.env, KIAN_JOB_ID: job.id, KIAN_JOB_ATTEMPT: String(opened.attempt_no) },
    stdio: ['ignore', 'pipe', 'pipe'],
    // detached: proses dapat process group sendiri. Tanpa ini, kill cuma
    // kena shell-nya, sementara anaknya (sleep, test runner) tetap hidup dan
    // nahan stdout — proses "dibunuh" tapi attempt gak pernah kelar.
    detached: process.platform !== 'win32',
  });

  let killTimer: NodeJS.Timeout | null = null;
  if (timeoutMs > 0) {
    killTimer = setTimeout(() => {
      timedOut = true;
      watchdogFired = true;
      // SIGTERM dulu: kasih kesempatan proses nulis log terakhir. SIGKILL
      // cadangan 3 detik kemudian kalau dia bandel.
      signalTree(child, 'SIGTERM');
      setTimeout(() => signalTree(child, 'SIGKILL'), 3000).unref?.();
    }, timeoutMs);
  }

  child.stdout?.on('data', (d: Buffer) => writeLog(d));
  child.stderr?.on('data', (d: Buffer) => writeLog(d));

  if (options.onSpawn) {
    try {
      options.onSpawn({
        pid: child.pid ?? null,
        kill: (sig: NodeJS.Signals = 'SIGTERM') => signalTree(child, sig),
      });
    } catch {
      // Callback pemanggil error bukan alasan menggagalkan job.
    }
  }

  const { code, signal } = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.on('error', (err: NodeJS.ErrnoException) => {
      writeLog(Buffer.from(`spawn error: ${err.message}\n`));
      resolve({ code: err.code === 'ENOENT' ? 127 : 126, signal: null });
    });
    child.on('close', (c, s) => resolve({ code: c, signal: s }));
  });

  if (killTimer) clearTimeout(killTimer);

  // Flush log dulu, baru tutup row. Urutan ini disengaja: row yang udah
  // 'finished' tapi log-nya belum kebaca itu jejak audit yang bohong.
  await new Promise<void>((resolve) => logStream.end(resolve));

  const effectiveExit = timedOut ? EXIT_TIMEOUT : code;
  const status = statusFromExit(effectiveExit, signal, watchdogFired);

  let summary = Buffer.concat(chunks).toString('utf8').trim();
  if (summary.length > maxSummaryBytes) summary = summary.slice(-maxSummaryBytes);
  if (timedOut) summary = `[timeout setelah ${timeoutMs}ms]\n${summary}`.trim();
  else if (status === 'killed') summary = `[proses dihentikan signal ${signal ?? 'tidak dikenal'}]\n${summary}`.trim();
  if (!summary) summary = `(tidak ada output) exit=${effectiveExit ?? 'null'} signal=${signal ?? 'null'}`;

  const attempt = finishAttempt({
    jobId: job.id,
    attemptNo: opened.attempt_no,
    status,
    exitCode: effectiveExit,
    summary,
  });

  return {
    job,
    attempt,
    exitCode: effectiveExit,
    signal,
    timedOut,
    logPath,
    summary,
  };
}

/**
 * Daftarkan job (idempoten) lalu jalankan satu attempt. Ini entry point yang
 * dipakai buat job pertama jam 07:00 — belum ada cron, belum ada retry.
 */
export async function registerAndRun(
  definition: UpsertJobInput,
  options: RunJobOptions = {},
): Promise<RunJobResult> {
  upsertJob(definition);
  return runJobOnce(definition.id, options);
}

/** Exit code proses ini kalau attempt-nya gagal — dipakai CLI buat propagate. */
export function exitCodeForProcess(result: RunJobResult): number {
  if (result.exitCode === null) return 1;
  return result.exitCode;
}

/**
 * Jalankan job lewat `kian run --headless` — jalur yang sama dengan yang dipakai
 * manusia dan CI.
 *
 * Kenapa tidak spawn shell sendiri: `runHeadless` sudah punya (a) kontrak exit
 * code 0/1/2/124, (b) journal task yang jadi bukti kerja, (c) watchdog
 * no-progress. Kalau job runner melewatinya, semua itu hilang untuk job — dan
 * justru job yang paling butuh bukti, karena tidak ada manusia yang nonton.
 *
 * Attempt TIDAK dibuka di sini. `runHeadless` yang membukanya (lewat `--job`),
 * supaya cwd yang salah keluar 2 tanpa meninggalkan row 'failed' palsu.
 */
async function runJobViaHeadless(
  job: JobRow,
  instruction: string,
  opts: {
    timeoutMs: number;
    maxSummaryBytes: number;
    logDir: string;
    onSpawn?: RunJobOptions['onSpawn'];
    slot?: string | null;
  },
): Promise<RunJobResult> {
  const { runHeadless } = await import('../run-headless.ts');

  const journalDir = opts.logDir;
  fs.mkdirSync(journalDir, { recursive: true });

  const child = spawn(process.execPath, [
    // Loader absolut: `--import tsx` (bare) di-resolve dari cwd job, bukan repo.
    '--import', TSX_REGISTER_URL,
    path.join(REPO_ROOT, 'bin', 'kian'),
    'run', '--headless',
    '--task', instruction,
    '--job', job.id,
    '--job-name', job.name,
    '--timeout', String(Math.max(1, Math.ceil(opts.timeoutMs / 1000))),
    '--journal-dir', journalDir,
    '--json',
  ], {
    cwd: job.cwd || process.cwd(),
    env: {
      ...process.env,
      KIAN_JOB_ID: job.id,
      // Slot jadwal diteruskan ke proses headless supaya dia yang mengklaim
      // UNIQUE(job_id, slot). Kalau dua scheduler jalan bareng, INSERT di proses
      // anak yang ditolak — bukan di guard memori induk yang tidak kelihatan
      // antar-proses.
      ...(opts.slot ? { KIAN_JOB_SLOT: opts.slot } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });

  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (d: Buffer) => { stdout += d.toString(); });
  child.stderr?.on('data', (d: Buffer) => { stderr += d.toString(); });

  let timedOut = false;
  let killTimer: NodeJS.Timeout | null = null;
  // Beri kelonggaran: runHeadless punya timeout sendiri. Ini jaring terakhir
  // kalau prosesnya menggantung di luar kendali watchdog-nya.
  killTimer = setTimeout(() => { timedOut = true; signalTree(child, 'SIGKILL'); }, opts.timeoutMs + 30_000);

  if (opts.onSpawn) {
    try { opts.onSpawn({ pid: child.pid ?? null, kill: (s: NodeJS.Signals = 'SIGTERM') => signalTree(child, s) }); } catch { /* abaikan */ }
  }

  const { code } = await new Promise<{ code: number | null }>((resolve) => {
    child.on('error', () => resolve({ code: 1 }));
    child.on('close', (c) => resolve({ code: c }));
  });
  if (killTimer) clearTimeout(killTimer);

  // Payload JSON terakhir di stdout = hasil run. Kalau tidak ada (crash sebelum
  // nulis), exit code proses yang jadi kebenaran — bukan tebakan.
  let payload: { exitCode?: number; status?: string; reason?: string } | null = null;
  for (const line of stdout.trim().split('\n').reverse()) {
    if (!line.startsWith('{')) continue;
    try { payload = JSON.parse(line); break; } catch { /* bukan payload */ }
  }

  const exitCode = payload?.exitCode ?? code ?? 1;
  const latest = getLatestAttempt(job.id);
  const summary = [payload?.reason, stderr.trim()].filter(Boolean).join('\n').slice(-opts.maxSummaryBytes)
    || `(tanpa output) exit=${exitCode}`;

  // Slot sudah diklaim proses lain: bukan kegagalan, bukan juga keberhasilan.
  // Dilempar keluar supaya scheduler bisa mencatatnya sebagai "dilewati" dan
  // tidak menghitungnya sebagai run sukses.
  if (opts.slot && /sudah diklaim/i.test(summary)) {
    const err = new Error(`slot ${opts.slot} sudah diklaim`) as Error & { code?: string };
    err.code = 'SLOT_CLAIMED';
    throw err;
  }

  return {
    job,
    attempt: latest as JobAttemptRow,
    exitCode,
    signal: null,
    timedOut: timedOut || exitCode === EXIT_TIMEOUT,
    logPath: latest?.log_path ?? null,
    summary,
  };
}
