// Test jobs/journal minimal (M111).
//
// Yang diuji bukan "fungsi kebalik nilai" — tapi kontrak yang gampang dilanggar:
// exit code harus dari proses, attempt harus idempoten, timeout harus kebaca
// timeout (bukan gagal biasa), dan log harus ada di disk sebelum row ditutup.
//
// Dua hal soal bentuk test ini:
//
// 1. Cross-platform: semua perintah lewat `process.execPath -e "..."`, bukan
//    `true`/`false`/`sleep`. Satu jalur untuk Linux, macOS, Windows. Kalau pakai
//    perintah shell, test ini cuma pindah dari "lulus di CI" ke "di-skip di
//    Windows" — dan skip itu menyembunyikan regresi tanpa ada yang sadar.
//
// 2. Pakai counter manual (check/checkAsync), bukan `node:test`. run-suite.sh
//    menghitung dari baris "N pass, N fail"; output TAP `node:test` gak punya
//    baris itu, jadi file ini kecatat "0 pass, 0 fail" dan assertion yang rusak
//    gak akan pernah bikin CI merah.
//
// Written by K' + theo (agent)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-jobs-'));
process.env.HOME = tmpHome;

const { upsertJob, getJob, listJobs, startAttempt, finishAttempt, getAttempts, getLatestAttempt } =
  await import('../src/db.ts');
const { runJobOnce, statusFromExit, classifyExit, parseJobCommand, EXIT_TIMEOUT } =
  await import('../src/core/jobs.ts');

const logDir = path.join(tmpHome, 'logs');

/** Perintah node one-liner — sama persis di semua OS. */
function nodeCmd(script) {
  return `"${process.execPath}" -e "${script.replace(/"/g, '\\"')}"`;
}
const CMD_OK = nodeCmd('console.log("halo-dari-job")');
const CMD_FAIL = nodeCmd('console.error("rusak"); process.exit(3)');
const CMD_SLOW = nodeCmd('console.log("mulai"); setTimeout(() => {}, 10000)');
const CMD_MISSING = 'perintah-yang-gak-ada-xyz';

let pass = 0;
let fail = 0;
async function check(label, fn) {
  try { await fn(); pass++; console.log(`  PASS ${label}`); }
  catch (err) { fail++; console.log(`  FAIL ${label}: ${err && err.message ? err.message : err}`); }
}

await check('upsertJob idempoten — id sama gak bikin row baru', () => {
  upsertJob({ id: 'job-a', command: CMD_OK, schedule: '0 7 * * *' });
  upsertJob({ id: 'job-a', command: CMD_OK, schedule: '0 7 * * *' });
  const all = listJobs().filter(j => j.id === 'job-a');
  assert.equal(all.length, 1);
});

await check('attempt pertama nomor 1, berikutnya naik', () => {
  upsertJob({ id: 'job-b', command: CMD_OK });
  const a1 = startAttempt('job-b');
  const a2 = startAttempt('job-b');
  assert.equal(a1.attempt_no, 1);
  assert.equal(a2.attempt_no, 2);
  assert.equal(a1.status, 'running');
});

await check("status 'succeeded' ditolak kalau exit code bukan 0", () => {
  upsertJob({ id: 'job-c', command: CMD_FAIL });
  const a = startAttempt('job-c');
  assert.throws(
    () => finishAttempt({ jobId: 'job-c', attemptNo: a.attempt_no, status: 'succeeded', exitCode: 1 }),
    /succeeded/,
  );
  assert.equal(getLatestAttempt('job-c').status, 'running');
});

await check('run sukses: exit 0, status succeeded, log ada', async () => {
  upsertJob({ id: 'job-ok', command: CMD_OK });
  const res = await runJobOnce('job-ok', { logDir, timeoutMs: 20000 });
  assert.equal(res.exitCode, 0);
  assert.equal(res.attempt.status, 'succeeded');
  assert.match(res.summary, /halo-dari-job/);
  assert.ok(fs.existsSync(res.logPath), 'log harus ada di disk');
});

await check('log_path dipersist ke row, bukan cuma di objek return', async () => {
  upsertJob({ id: 'job-logpath', command: CMD_OK });
  await runJobOnce('job-logpath', { logDir, timeoutMs: 20000 });
  // Baca langsung dari DB — bukan dari return value. Attempt yang menggantung
  // (proses dibunuh, mesin mati) tetap harus bisa ditelusuri lewat row saja.
  const db = new DatabaseSync(path.join(tmpHome, '.kian_data', 'kian.db'));
  try {
    const row = db.prepare(
      'SELECT log_path FROM job_attempts WHERE job_id = ? ORDER BY attempt_no DESC LIMIT 1',
    ).get('job-logpath');
    assert.ok(row.log_path, 'log_path di row gak boleh null');
    assert.ok(fs.existsSync(row.log_path), `file log harus ada: ${row.log_path}`);
  } finally { db.close(); }
});

await check('run gagal: exit code jujur, bukan 0', async () => {
  upsertJob({ id: 'job-fail', command: CMD_FAIL });
  const res = await runJobOnce('job-fail', { logDir, timeoutMs: 20000 });
  assert.equal(res.exitCode, 3);
  assert.equal(res.attempt.status, 'failed');
  assert.match(res.summary, /rusak/);
  assert.equal(getLatestAttempt('job-fail').exit_code, 3);
});

await check('timeout kebaca timeout, bukan gagal biasa', async () => {
  upsertJob({ id: 'job-slow', command: CMD_SLOW });
  const res = await runJobOnce('job-slow', { logDir, timeoutMs: 400 });
  assert.equal(res.timedOut, true);
  assert.equal(res.exitCode, EXIT_TIMEOUT);
  assert.equal(res.attempt.status, 'timeout');
  assert.match(res.summary, /mulai/);
  assert.match(res.summary, /timeout/);
});

await check('proses dibunuh signal dari luar dicatat killed, BUKAN timeout', async () => {
  upsertJob({ id: 'job-killed', command: CMD_SLOW });
  // Bunuh dari LUAR, persis seperti OOM killer atau operator yang nyuruh stop.
  // Watchdog kita tidak pernah menyala, jadi ini bukan timeout.
  //
  // Pakai onSpawn, bukan pgrep: pgrep cuma ada di Unix, dan test yang bergantung
  // ke pgrep bakal di-skip di Windows — skip itu yang bikin regresi lewat diam.
  let killer = null;
  const p = runJobOnce('job-killed', {
    logDir,
    timeoutMs: 60000,
    onSpawn: ({ kill }) => { killer = kill; },
  });
  await new Promise(r => setTimeout(r, 500));
  assert.ok(killer, 'onSpawn harus sudah dipanggil');
  assert.ok(getAttempts('job-killed').some(r => r.status === 'running'), 'attempt harus sudah terbuka');
  killer('SIGKILL');

  const res = await p;
  assert.equal(res.timedOut, false, 'watchdog tidak boleh menyala di kasus ini');
  assert.equal(res.attempt.status, 'killed');
  assert.notEqual(res.attempt.status, 'timeout');
  assert.match(res.summary, /signal/i);
});

await check('command gak ada: gagal dengan exit non-zero yang jujur, status failed', async () => {
  upsertJob({ id: 'job-missing', command: CMD_MISSING });
  const res = await runJobOnce('job-missing', { logDir, timeoutMs: 20000 });

  // Yang penting BUKAN angka pastinya, tapi tiga hal ini:
  //   1. exit code non-zero (bukan 0 = bukan "selesai palsu")
  //   2. status DB turun dari angka itu → 'failed'
  //   3. kegagalannya kelihatan di log/summary, bukan hilang
  //
  // Angka pastinya beda per OS dan itu wajar: spawn pakai `shell: true`, jadi
  // yang menolak adalah shell-nya, bukan spawn-nya. /bin/sh di Unix keluar 127
  // ("command not found"), cmd.exe di Windows keluar 1. Event ENOENT tidak
  // pernah nyala di dua-duanya. Ngunci 127 bikin test cuma hijau di Unix —
  // gerbangnya bolong di Windows tanpa ada yang sadar.
  assert.notEqual(res.exitCode, 0, 'command hilang tidak boleh exit 0');
  assert.equal(res.attempt.status, 'failed');
  assert.match(res.summary, /not found|tidak (di)?kenal|not recognized/i,
    `kegagalan command harus kelihatan di summary, dapat: ${JSON.stringify(res.summary.slice(0, 200))}`);
});

await check('riwayat attempt lengkap dan berurutan', async () => {
  upsertJob({ id: 'job-hist', command: CMD_OK });
  await runJobOnce('job-hist', { logDir, timeoutMs: 20000 });
  await runJobOnce('job-hist', { logDir, timeoutMs: 20000 });
  const attempts = getAttempts('job-hist');
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts.map(a => a.attempt_no), [2, 1]);
  assert.ok(attempts.every(a => a.status === 'succeeded'));
});

await check('classifyExit & statusFromExit', () => {
  assert.equal(classifyExit(0), 'success');
  assert.equal(classifyExit(1), 'failed');
  assert.equal(classifyExit(124), 'timeout');
  // Signal dari luar tanpa watchdog → killed, bukan timeout.
  assert.equal(classifyExit(null, 'SIGKILL', false), 'killed');
  // Signal yang dikirim watchdog kita → timeout.
  assert.equal(classifyExit(null, 'SIGTERM', true), 'timeout');

  assert.equal(statusFromExit(0), 'succeeded');
  assert.equal(statusFromExit(1), 'failed');
  assert.equal(statusFromExit(124), 'timeout');
  assert.equal(statusFromExit(null, 'SIGKILL', false), 'killed');
  assert.equal(statusFromExit(null, 'SIGTERM', true), 'timeout');
});

// ── Satu jalur: job → `kian run --headless` ────────────────────────────────
// Sebelum ini, job runner spawn shell sendiri dan melewati kontrak journal.
// Job jalan, tapi journal task kosong — jadi "exit 0 hanya kalau journal
// completed" tidak berlaku untuk job. Justru job yang paling butuh bukti.

await check('parseJobCommand: kian run → instruksi, bukan perintah shell', () => {
  assert.deepEqual(parseJobCommand('kian run --headless --task "cek repo"'), { instruction: 'cek repo' });
  assert.deepEqual(parseJobCommand("kian run --headless 'cek repo'"), { instruction: 'cek repo' });
  // Format lama (perintah shell bebas) tetap jalan apa adanya.
  assert.deepEqual(parseJobCommand('npm test'), { shellCommand: 'npm test' });
  assert.deepEqual(parseJobCommand('echo halo'), { shellCommand: 'echo halo' });
});

await check('job lewat kian run menghasilkan journal task (satu jalur, bukan dua)', async () => {
  // Job didefinisikan sebagai instruksi kian run — bukan perintah shell.
  // Kalau jalur masih dobel, attempt kecatat TAPI journal task kosong.
  upsertJob({
    id: 'job-headless-path',
    command: 'kian run --headless --task "baca package.json lalu sebutkan version"',
    cwd: process.cwd(),
  });
  const res = await runJobOnce('job-headless-path', { logDir, timeoutMs: 120_000 });

  // Provider di mesin test bisa mati; yang diuji bukan suksesnya task, tapi
  // bahwa jalur headless benar-benar dipakai dan journal-nya lahir.
  assert.equal(typeof res.exitCode, 'number', 'exit code harus angka dari hasil run');
  const latest = getLatestAttempt('job-headless-path');
  assert.ok(latest, 'attempt harus tercatat');
  assert.notEqual(latest.status, 'running', 'attempt harus ditutup');

  // Bukti jalur tunggal: journal task harus ada di folder yang sama.
  const journals = fs.readdirSync(logDir).filter(f => f.endsWith('.jsonl'));
  assert.ok(journals.length > 0, 'journal task harus lahir lewat runHeadless');
  const entries = fs.readFileSync(path.join(logDir, journals[0]), 'utf8').trim().split('\n');
  assert.ok(entries.length > 0, 'journal harus berisi entry task_start');
});

await check('job dengan cwd BEDA dari repo root tetap jalan', async () => {
  // Kasus produksi, bukan tepi: job 07:00 biasanya punya cwd ke folder kerja
  // user, bukan root repo. Kalau path `bin/kian` dihitung dari process.cwd(),
  // node gagal load modul dan keluar 1 SEBELUM satu attempt pun dibuka — job
  // kelihatan "tidak pernah jalan", bukan "gagal".
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-cwd-'));
  const cwdLogDir = path.join(workDir, 'journals');

  upsertJob({
    id: 'job-foreign-cwd',
    command: 'kian run --headless --task "cek apa saja"',
    cwd: workDir,
  });
  const res = await runJobOnce('job-foreign-cwd', { logDir: cwdLogDir, timeoutMs: 120_000 });

  const latest = getLatestAttempt('job-foreign-cwd');
  assert.ok(latest, 'attempt harus tercatat — job tidak boleh mati sebelum sempat nyatat');
  assert.notEqual(latest.status, 'running', 'attempt harus ditutup');
  assert.doesNotMatch(String(res.summary || ''), /ERR_MODULE_NOT_FOUND/,
    `path bin/kian harus dari lokasi modul, bukan cwd: ${res.summary}`);
});

console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
