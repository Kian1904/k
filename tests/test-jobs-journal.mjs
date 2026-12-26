// Test jobs/journal minimal (M111).
//
// Yang diuji bukan "fungsi kebalik nilai" — tapi kontrak yang gampang dilanggar:
// exit code harus dari proses, attempt harus idempoten, timeout harus kebaca
// timeout (bukan gagal biasa), dan log harus ada di disk sebelum row ditutup.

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

test('upsertJob idempoten — id sama gak bikin row baru', () => {
  upsertJob({ id: 'job-a', command: 'echo hi', schedule: '0 7 * * *' });
  upsertJob({ id: 'job-a', command: 'echo hi2', schedule: '0 7 * * *' });
  const all = listJobs().filter(j => j.id === 'job-a');
  assert.equal(all.length, 1);
  assert.equal(getJob('job-a').command, 'echo hi2');
});

test('attempt pertama nomor 1, berikutnya naik', () => {
  upsertJob({ id: 'job-b', command: 'true' });
  const a1 = startAttempt('job-b');
  const a2 = startAttempt('job-b');
  assert.equal(a1.attempt_no, 1);
  assert.equal(a2.attempt_no, 2);
  assert.equal(a1.status, 'running');
});

test("status 'succeeded' ditolak kalau exit code bukan 0", () => {
  upsertJob({ id: 'job-c', command: 'false' });
  const a = startAttempt('job-c');
  assert.throws(
    () => finishAttempt({ jobId: 'job-c', attemptNo: a.attempt_no, status: 'succeeded', exitCode: 1 }),
    /succeeded/,
  );
  // Row tetap 'running' — gak ada yang ketutup diam-diam.
  assert.equal(getLatestAttempt('job-c').status, 'running');
});

test('run sukses: exit 0, status succeeded, log ada', async () => {
  upsertJob({ id: 'job-ok', command: 'echo halo-dari-job' });
  const res = await runJobOnce('job-ok', { logDir, timeoutMs: 20000 });
  assert.equal(res.exitCode, 0);
  assert.equal(res.attempt.status, 'succeeded');
  assert.match(res.summary, /halo-dari-job/);
  assert.ok(fs.existsSync(res.logPath), 'log harus ada di disk');
});

test('run gagal: exit code jujur, bukan 0', async () => {
  upsertJob({ id: 'job-fail', command: 'echo rusak >&2; exit 3' });
  const res = await runJobOnce('job-fail', { logDir, timeoutMs: 20000 });
  assert.equal(res.exitCode, 3);
  assert.equal(res.attempt.status, 'failed');
  assert.match(res.summary, /rusak/);
  assert.equal(getLatestAttempt('job-fail').exit_code, 3);
});

test('timeout kebaca timeout, bukan gagal biasa', async () => {
  upsertJob({ id: 'job-slow', command: 'echo mulai; sleep 10' });
  const res = await runJobOnce('job-slow', { logDir, timeoutMs: 400 });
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
  upsertJob({ id: 'job-hist', command: 'true' });
  await runJobOnce('job-hist', { logDir, timeoutMs: 20000 });
  await runJobOnce('job-hist', { logDir, timeoutMs: 20000 });
  const attempts = getAttempts('job-hist');
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts.map(a => a.attempt_no), [2, 1]);
  assert.ok(attempts.every(a => a.status === 'succeeded'));
});

test('statusFromExit & isTimeoutExit', () => {
  assert.equal(statusFromExit(0), 'succeeded');
  assert.equal(statusFromExit(1), 'failed');
  assert.equal(statusFromExit(124), 'timeout');
  assert.equal(statusFromExit(null, 'SIGKILL'), 'timeout');
  assert.equal(isTimeoutExit(124), true);
  assert.equal(isTimeoutExit(0), false);
});
