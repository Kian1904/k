// Test kepemilikan attempt: pid + heartbeat_at (M-lalu, `kian daemon`).
//
// Yang diuji di sini bukan "reconcile jalan" — itu sudah ada. Yang diuji adalah
// keputusan yang gampang lolos review tapi salah di lapangan:
//
//   daemon kedua tidak boleh menutup attempt yang masih dipegang daemon pertama.
//
// Reconcile versi lama menutup SEMUA row 'running'. Aman selama cuma satu
// daemon. Begitu Termux menjalankan satu dan cron menjalankan satu lagi, daemon
// kedua nyala → job yang sedang jalan ditutup 'killed' → finishAttempt yang asli
// gagal karena row-nya sudah bukan 'running', dan laporannya bilang "dibunuh"
// padahal sukses.
//
// Semua kasus di bawah memakai isAlive palsu. Itu disengaja: perilaku reconcile
// yang mau dibuktikan adalah KEPUTUSANNYA, bukan apakah /proc di mesin ini bisa
// dibaca. Test yang bergantung proses nyata bakal flaky di CI.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-heartbeat-'));
process.env.HOME = tmpHome;

const {
  upsertJob,
  startAttempt,
  finishAttempt,
  reconcileStaleAttempts,
  heartbeatAttempt,
  heartbeatOwnedAttempts,
  getLatestAttempt,
} = await import('../src/db.ts');

let pass = 0;
let fail = 0;
async function check(label, fn) {
  try { await fn(); pass++; console.log(`  PASS ${label}`); }
  catch (err) { fail++; console.log(`  FAIL ${label}: ${err && err.message ? err.message : err}`); }
}

/** Proses yang dijamin sudah mati: spawn lalu tunggu exit. */
async function deadPid() {
  const child = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  const pid = child.pid;
  await new Promise((resolve) => child.on('exit', resolve));
  return pid;
}

const alwaysAlive = () => true;
const alwaysDead = () => false;

// ── Kolom baru ada dan terisi ──────────────────────────────────────────────

await check('attempt baru mencatat pid pemilik + heartbeat awal', () => {
  upsertJob({ id: 'hb-new', command: 'echo x' });
  const a = startAttempt('hb-new', null, null, 424242);
  assert.equal(a.pid, 424242, 'pid pemilik harus tersimpan');
  assert.ok(a.heartbeat_at, 'heartbeat_at harus terisi saat attempt dibuka');
});

await check('startAttempt tanpa pid eksplisit menyimpan NULL, bukan menebak', () => {
  upsertJob({ id: 'hb-nopid', command: 'echo x' });
  const a = startAttempt('hb-nopid', null, null);
  assert.equal(a.pid, null, 'pemanggil lama tidak boleh tiba-tiba punya pid');
});

// ── Kasus 2 (acceptance): dua daemon bareng ────────────────────────────────

await check('daemon kedua TIDAK menutup attempt yang pid-nya masih hidup', () => {
  upsertJob({ id: 'hb-live', command: 'echo x' });
  const a = startAttempt('hb-live', null, '2026-12-28T07:00', 900001);

  // Daemon kedua start: reconcile melihat row ini, pemiliknya (900001) hidup.
  // Row yatim dari kasus sebelumnya di DB yang sama ikut tertutup — yang
  // dibuktikan di sini adalah row MILIK daemon pertama tidak tersentuh.
  reconcileStaleAttempts('daemon kedua', { isAlive: alwaysAlive });

  const after = getLatestAttempt('hb-live');
  assert.equal(after.status, 'running', 'attempt yang hidup harus tetap running');
  assert.equal(after.attempt_no, a.attempt_no);
  assert.equal(after.exit_code, null, 'exit code tidak boleh disentuh');
  assert.equal(after.finished_at, null, 'finished_at tidak boleh diisi');
});

await check('finishAttempt dari pemilik asli tetap jalan setelah reconcile daemon lain', () => {
  upsertJob({ id: 'hb-owner-finish', command: 'echo x' });
  startAttempt('hb-owner-finish', null, '2026-12-28T08:00', 900002);
  reconcileStaleAttempts('daemon kedua', { isAlive: alwaysAlive });

  const done = finishAttempt({
    jobId: 'hb-owner-finish',
    attemptNo: 1,
    status: 'succeeded',
    exitCode: 0,
    summary: 'selesai normal',
  });
  assert.equal(done.status, 'succeeded');
  assert.equal(done.exit_code, 0);
});

await check('heartbeat menyegarkan HANYA attempt milik pid ini', () => {
  upsertJob({ id: 'hb-beat', command: 'echo x' });
  const mine = startAttempt('hb-beat', null, null, 910001);
  const theirs = startAttempt('hb-beat', null, null, 910002);

  const touched = heartbeatAttempt('hb-beat', theirs.attempt_no, 910001);
  assert.equal(touched, 0, 'attempt milik pid lain tidak boleh tersentuh');

  const own = heartbeatAttempt('hb-beat', mine.attempt_no, 910001);
  assert.equal(own, 1, 'attempt sendiri harus tersegarkan');

  assert.equal(heartbeatOwnedAttempts(910001), 1, 'satu row milik pid ini');
  assert.equal(heartbeatOwnedAttempts(123456), 0, 'pid asing tidak punya row');
});

// ── Kasus 3 (acceptance): attempt yatim ────────────────────────────────────

await check('attempt yatim (pid mati) ditutup killed, exit_code NULL', () => {
  upsertJob({ id: 'hb-orphan', command: 'echo x' });
  startAttempt('hb-orphan', null, null, 777001);

  // heartbeat basi: pid mati DAN heartbeat lewat TTL.
  const closed = reconcileStaleAttempts('pemilik hilang', {
    isAlive: alwaysDead,
    now: () => Date.now() + 10 * 60 * 1000,
    heartbeatTtlMs: 60_000,
  });

  assert.ok(closed.some(r => r.job_id === 'hb-orphan'), 'attempt yatim harus dilaporkan');
  const after = getLatestAttempt('hb-orphan');
  assert.equal(after.status, 'killed');
  assert.equal(after.exit_code, null, 'exit code tidak boleh dikarang');
  assert.match(String(after.summary), /pemilik hilang/);
});

await check('pid mati tapi heartbeat masih segar → jangan ditutup dulu', () => {
  upsertJob({ id: 'hb-fresh', command: 'echo x' });
  startAttempt('hb-fresh', null, null, 777002);

  // Proses baru saja mati; heartbeat baru beberapa detik lalu.
  const closed = reconcileStaleAttempts('pemilik hilang', {
    isAlive: alwaysDead,
    heartbeatTtlMs: 60_000,
  });
  assert.equal(closed.length, 0, 'heartbeat masih segar → bukan yatim');
  assert.equal(getLatestAttempt('hb-fresh').status, 'running');
});

await check('pid mati membuktikan yatim walau heartbeat belum basi', () => {
  upsertJob({ id: 'hb-dead-no-ttl', command: 'echo x' });
  startAttempt('hb-dead-no-ttl', null, null, 777003);

  // TTL 0 = heartbeat tidak menyelamatkan apa pun. Butuh pid benar-benar mati.
  const closed = reconcileStaleAttempts('pid mati', {
    isAlive: alwaysDead,
    heartbeatTtlMs: 0,
    now: () => Date.now() + 1000,
  });
  assert.ok(closed.some(r => r.job_id === 'hb-dead-no-ttl'));
});

await check('row lama tanpa pid tetap ditutup (perilaku tidak berubah)', () => {
  upsertJob({ id: 'hb-legacy', command: 'echo x' });
  startAttempt('hb-legacy', null, null); // pid NULL, seperti row pra-migrasi

  const closed = reconcileStaleAttempts('row lama', { isAlive: alwaysAlive });
  assert.ok(
    closed.some(r => r.job_id === 'hb-legacy'),
    'row tanpa pid tidak punya cara dibuktikan hidup → anggap yatim',
  );
});

// ── Audit trail tidak boleh di-rewrite ────────────────────────────────────

await check('attempt yang sudah ditutup tidak bisa ditutup lagi dengan status lain', () => {
  upsertJob({ id: 'hb-rewrite', command: 'echo x' });
  const a = startAttempt('hb-rewrite', null, null, 888001);
  reconcileStaleAttempts('dibunuh', { isAlive: alwaysDead, heartbeatTtlMs: 0 });

  assert.throws(
    () => finishAttempt({ jobId: 'hb-rewrite', attemptNo: a.attempt_no, status: 'succeeded', exitCode: 0 }),
    /sudah ditutup sebagai 'killed'/,
  );
  assert.equal(getLatestAttempt('hb-rewrite').status, 'killed', 'status asli tidak boleh berubah');
});

// ── Expiry setelah heartbeat berhenti ─────────────────────────────────────

await check('setelah pemilik berhenti berdetak, attempt akhirnya ditutup', () => {
  upsertJob({ id: 'hb-stop', command: 'echo x' });
  startAttempt('hb-stop', null, null, 999001);

  // Selama berdetak, aman.
  const freshClosed = reconcileStaleAttempts('x', { isAlive: alwaysAlive });
  assert.equal(freshClosed.length, 0);

  // Detak berhenti (proses mati) + TTL lewat → baru ditutup.
  const later = reconcileStaleAttempts('detak berhenti', {
    isAlive: alwaysDead,
    heartbeatTtlMs: 60_000,
    now: () => Date.now() + 5 * 60 * 1000,
  });
  assert.ok(later.some(r => r.job_id === 'hb-stop'));
  assert.equal(getLatestAttempt('hb-stop').status, 'killed');
});

console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
