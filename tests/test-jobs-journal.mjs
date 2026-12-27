// Test jobs/journal minimal (M111).
//
// Yang diuji bukan "fungsi kebalik nilai" — tapi kontrak yang gampang dilanggar:
// exit code harus dari proses, attempt harus idempoten, timeout harus kebaca
// timeout (bukan gagal biasa), dan log harus ada di disk sebelum row ditutup.
//
// Semua command di sini WAJIB cross-platform: node dipakai sebagai interpreter
// (bukan `true`/`false`/`sleep`, yang cuma ada di shell POSIX). Tanpa itu test
// ini skip di Windows dan gerbangnya bolong di satu OS.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-jobs-'));
process.env.HOME = tmpHome;

const { upsertJob, getJob, listJobs, startAttempt, finishAttempt, getAttempts, getLatestAttempt } =
  await import('../src/db.ts');
const { runJobOnce, statusFromExit, isTimeoutExit, EXIT_TIMEOUT } = await import('../src/core/jobs.ts');

const logDir = path.join(tmpHome, 'logs');

// Command cross-platform: node yang sedang jalan dipakai sebagai interpreter,
// argumennya di-quote buat shell. Nol dependensi eksternal, nol cabang OS.
const NODE = JSON.stringify(process.execPath);
const cmdOk = `${NODE} -e "console.log('halo-dari-job')"`;
const cmdFail = `${NODE} -e "console.error('rusak'); process.exit(3)"`;
const cmdNoop = `${NODE} -e "0"`;
const cmdSlow = `${NODE} -e "console.log('mulai'); setTimeout(() => {}, 10000)"`;

test('upsertJob idempoten — id sama gak bikin row baru', () => {
  upsertJob({ id: 'job-a', command: cmdOk, schedule: '0 7 * * *' });
  upsertJob({ id: 'job-a', command: `${cmdOk} // v2`, schedule: '0 7 * * *' });
  const all = listJobs().filter(j => j.id === 'job-a');
  assert.equal(all.length, 1);
  assert.match(getJob('job-a').command, /v2/);
});

test('attempt pertama nomor 1, berikutnya naik', () => {
  upsertJob({ id: 'job-b', command: cmdNoop });
  const a1 = startAttempt('job-b');
  const a2 = startAttempt('job-b');
  assert.equal(a1.attempt_no, 1);
  assert.equal(a2.attempt_no, 2);
  assert.equal(a1.status, 'running');
});

test("status 'succeeded' ditolak kalau exit code bukan 0", () => {
  upsertJob({ id: 'job-c', command: cmdFail });
  const a = startAttempt('job-c');
  assert.throws(
    () => finishAttempt({ jobId: 'job-c', attemptNo: a.attempt_no, status: 'succeeded', exitCode: 1 }),
    /succeeded/,
  );
  // Row tetap 'running' — gak ada yang ketutup diam-diam.
  assert.equal(getLatestAttempt('job-c').status, 'running');
});

test('run sukses: exit 0, status succeeded, log ada DAN tercatat di row', async () => {
  upsertJob({ id: 'job-ok', command: cmdOk });
  const res = await runJobOnce('job-ok', { logDir, timeoutMs: 20000 });
  assert.equal(res.exitCode, 0);
  assert.equal(res.attempt.status, 'succeeded');
  assert.match(res.summary, /halo-dari-job/);
  assert.ok(fs.existsSync(res.logPath), 'log harus ada di disk');
  // log_path harus tersimpan di DB, bukan cuma di objek return.
  assert.equal(getLatestAttempt('job-ok').log_path, res.logPath);
});

test('run gagal: exit code jujur, bukan 0', async () => {
  upsertJob({ id: 'job-fail', command: cmdFail });
  const res = await runJobOnce('job-fail', { logDir, timeoutMs: 20000 });
  assert.equal(res.exitCode, 3);
  assert.equal(res.attempt.status, 'failed');
  assert.match(res.summary, /rusak/);
  assert.equal(getLatestAttempt('job-fail').exit_code, 3);
});

test('timeout kebaca timeout, bukan gagal biasa', async () => {
  upsertJob({ id: 'job-slow', command: cmdSlow });
  const res = await runJobOnce('job-slow', { logDir, timeoutMs: 500 });
  assert.equal(res.timedOut, true);
  assert.equal(res.exitCode, EXIT_TIMEOUT);
  assert.equal(res.attempt.status, 'timeout');
  // Log yang ditulis SEBELUM dibunuh harus tetap kebaca.
  assert.match(res.summary, /mulai/);
  assert.match(res.summary, /timeout/);
});

test('command gak ada: exit 127, status failed', async () => {
  upsertJob({ id: 'job-missing', command: 'perintah-yang-gak-ada-xyz' });
  const res = await runJobOnce('job-missing', { logDir, timeoutMs: 20000 });
  assert.equal(res.exitCode, 127);
  assert.equal(res.attempt.status, 'failed');
});

test('riwayat attempt lengkap dan berurutan', async () => {
  upsertJob({ id: 'job-hist', command: cmdNoop });
  await runJobOnce('job-hist', { logDir, timeoutMs: 20000 });
  await runJobOnce('job-hist', { logDir, timeoutMs: 20000 });
  const attempts = getAttempts('job-hist');
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts.map(a => a.attempt_no), [2, 1]);
  assert.ok(attempts.every(a => a.status === 'succeeded'));
  // Setiap attempt harus punya log sendiri; log_path null = jejak audit hilang.
  assert.ok(attempts.every(a => typeof a.log_path === 'string' && a.log_path.length > 0));
});

test('statusFromExit & isTimeoutExit', () => {
  assert.equal(statusFromExit(0), 'succeeded');
  assert.equal(statusFromExit(1), 'failed');
  assert.equal(statusFromExit(124), 'timeout');
  // Signal eksternal bukan timeout: beda kelas, beda kebijakan retry.
  assert.equal(statusFromExit(null, 'SIGKILL'), 'cancelled');
  assert.equal(statusFromExit(null, 'SIGTERM'), 'cancelled');
  assert.equal(statusFromExit(null, null), 'failed');
  assert.equal(isTimeoutExit(124), true);
  assert.equal(isTimeoutExit(0), false);
  // Bug lama: signal eksternal ikut disebut timeout.
  assert.equal(isTimeoutExit(null, 'SIGKILL'), false);
});
