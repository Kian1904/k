// Test penjadwal job (M114).
//
// Yang diuji adalah keputusan yang gampang salah dan gampang lolos review:
// aturan OR tanggal-vs-hari ala cron POSIX, "jangan jalan dua kali di slot
// yang sama", dan "slot yang kelewat jangan dikejar". Ketiganya tidak kelihatan
// dari membaca kode yang rapi.
//
// Pakai counter manual (check/checkAsync) — run-suite.sh menghitung dari baris
// "N pass, N fail", bukan dari output TAP.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-sched-'));
process.env.HOME = tmpHome;

const { parseCron, matchesCron, slotKey, startScheduler } = await import('../src/core/job-scheduler.ts');
const { upsertJob, getAttempts, startAttempt, reconcileStaleAttempts, getLatestAttempt } =
  await import('../src/db.ts');

let pass = 0;
let fail = 0;
async function check(label, fn) {
  try { await fn(); pass++; console.log(`  PASS ${label}`); }
  catch (err) { fail++; console.log(`  FAIL ${label}: ${err && err.message ? err.message : err}`); }
}

// ── Parser ─────────────────────────────────────────────────────────────────

await check('cron 5 bidang: 0 7 * * * cocok jam 07:00 saja', () => {
  const f = parseCron('0 7 * * *');
  assert.equal(matchesCron(f, new Date(2026, 11, 28, 7, 0)), true);
  assert.equal(matchesCron(f, new Date(2026, 11, 28, 7, 1)), false);
  assert.equal(matchesCron(f, new Date(2026, 11, 28, 8, 0)), false);
});

await check('daftar & rentang: 0,30 6-8 * * *', () => {
  const f = parseCron('0,30 6-8 * * *');
  assert.equal(matchesCron(f, new Date(2026, 11, 28, 6, 0)), true);
  assert.equal(matchesCron(f, new Date(2026, 11, 28, 8, 30)), true);
  assert.equal(matchesCron(f, new Date(2026, 11, 28, 9, 0)), false);
  assert.equal(matchesCron(f, new Date(2026, 11, 28, 7, 15)), false);
});

await check('langkah: */15 * * * *', () => {
  const f = parseCron('*/15 * * * *');
  for (const m of [0, 15, 30, 45]) {
    assert.equal(matchesCron(f, new Date(2026, 11, 28, 3, m)), true, `menit ${m} harus cocok`);
  }
  assert.equal(matchesCron(f, new Date(2026, 11, 28, 3, 7)), false);
});

await check('cron salah ditolak dengan pesan jelas, bukan diam-diam', () => {
  assert.throws(() => parseCron('0 7 * *'), /5 bidang/);
  assert.throws(() => parseCron('60 * * * *'), /jangkauan/);
  assert.throws(() => parseCron('0 25 * * *'), /jangkauan/);
  assert.throws(() => parseCron('*/0 * * * *'), /langkah/);
});

// ── Aturan OR tanggal vs hari (cron POSIX) ─────────────────────────────────

await check('tanggal DAN hari dibatasi → OR, bukan AND', () => {
  // "0 7 1 * 1" = tiap tanggal 1 DAN tiap Senin.
  const f = parseCron('0 7 1 * 1');
  // 2026-12-28 adalah Senin (bukan tanggal 1) → harus cocok.
  const senin = new Date(2026, 11, 28, 7, 0);
  assert.equal(senin.getDay(), 1, 'prasyarat: 28 Des 2026 harus Senin');
  assert.equal(matchesCron(f, senin), true, 'Senin harus cocok walau bukan tanggal 1');

  // Tanggal 1 yang bukan Senin → juga harus cocok.
  const tgl1 = new Date(2026, 11, 1, 7, 0);
  assert.notEqual(tgl1.getDay(), 1, 'prasyarat: 1 Des 2026 bukan Senin');
  assert.equal(matchesCron(f, tgl1), true, 'tanggal 1 harus cocok walau bukan Senin');

  // Bukan tanggal 1 dan bukan Senin → tidak cocok.
  assert.equal(matchesCron(f, new Date(2026, 11, 2, 7, 0)), false);
});

await check('cuma tanggal dibatasi → AND dengan hari bebas', () => {
  const f = parseCron('0 7 15 * *');
  assert.equal(matchesCron(f, new Date(2026, 11, 15, 7, 0)), true);
  assert.equal(matchesCron(f, new Date(2026, 11, 16, 7, 0)), false);
});

await check('cuma hari dibatasi → AND dengan tanggal bebas', () => {
  const f = parseCron('0 7 * * 5');
  const jumat = new Date(2026, 11, 25, 7, 0);
  assert.equal(jumat.getDay(), 5, 'prasyarat: 25 Des 2026 Jumat');
  assert.equal(matchesCron(f, jumat), true);
  assert.equal(matchesCron(f, new Date(2026, 11, 24, 7, 0)), false);
});

// ── Slot ───────────────────────────────────────────────────────────────────

await check('slotKey unik per job per menit', () => {
  const a = slotKey('job-x', new Date(2026, 11, 28, 7, 0));
  const b = slotKey('job-x', new Date(2026, 11, 28, 7, 1));
  const c = slotKey('job-y', new Date(2026, 11, 28, 7, 0));
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.equal(a, slotKey('job-x', new Date(2026, 11, 28, 7, 0, 45)), 'detik tidak mengubah slot');
});

// ── Scheduler: satu run per slot, tidak mengejar yang kelewat ──────────────

await check('scheduler tidak menjalankan job dua kali di slot yang sama', async () => {
  const { startScheduler } = await import('../src/core/job-scheduler.ts');
  // Job dengan perintah shell sederhana: cepat, tidak butuh provider.
  upsertJob({ id: 'sched-once', command: `"${process.execPath}" -e "console.log(1)"`, schedule: '* * * * *' });

  const at = new Date(2026, 11, 28, 7, 0, 5);
  const s = startScheduler({ tickMs: 60_000, now: () => at, maxCatchUpMs: 3 * 60 * 60 * 1000 });
  try {
    await s.tick();
    const after1 = getAttempts('sched-once').length;
    await s.tick();
    const after2 = getAttempts('sched-once').length;
    assert.equal(after1, 1, 'tick pertama harus menjalankan sekali');
    assert.equal(after2, 1, 'tick kedua di menit yang sama tidak boleh menambah attempt');
  } finally {
    s.stop();
  }
});

await check('job disabled tidak dijalankan', async () => {
  const { startScheduler } = await import('../src/core/job-scheduler.ts');
  upsertJob({ id: 'sched-off', command: `"${process.execPath}" -e "console.log(1)"`, schedule: '* * * * *', enabled: false });
  const at = new Date(2026, 11, 28, 9, 0, 5);
  const s = startScheduler({ tickMs: 60_000, now: () => at });
  try {
    await s.tick();
    assert.equal(getAttempts('sched-off').length, 0);
  } finally { s.stop(); }
});

await check('jadwal tidak valid dilewati, bukan mematikan loop', async () => {
  const { startScheduler } = await import('../src/core/job-scheduler.ts');
  upsertJob({ id: 'sched-bad', command: 'echo x', schedule: 'bukan cron' });
  const skipped = [];
  const at = new Date(2026, 11, 28, 10, 0, 5);
  const s = startScheduler({ tickMs: 60_000, now: () => at, onSkip: (i) => skipped.push(i) });
  try {
    await s.tick();
    assert.ok(skipped.some(i => i.job.id === 'sched-bad' && /jadwal tidak valid/.test(i.reason)),
      'job dengan jadwal rusak harus dilaporkan lewat onSkip');
  } finally { s.stop(); }
});

// ── Pengunci slot: UNIQUE(job_id, slot) ────────────────────────────────────
// UNIQUE(job_id, attempt_no) TIDAK mencegah satu jadwal jalan dua kali:
// attempt_no dihitung MAX+1, jadi run kedua dapat nomor baru dan lolos.

await check('slot yang sama ditolak DB, bukan cuma di-guard memori', () => {
  upsertJob({ id: 'uniq-job', command: 'echo x', schedule: '0 7 * * *' });
  const a = startAttempt('uniq-job', null, '2026-12-28T07:00');
  assert.equal(a.slot, '2026-12-28T07:00');
  // Klaim kedua untuk slot yang sama — ini yang bakal terjadi kalau ada dua
  // scheduler jalan bareng di dua terminal, atau kalau guard memori meleset.
  assert.throws(
    () => startAttempt('uniq-job', null, '2026-12-28T07:00'),
    /UNIQUE|constraint/i,
    'slot yang sama harus ditolak di level DB',
  );
  // Slot berbeda tetap boleh.
  const b = startAttempt('uniq-job', null, '2026-12-29T07:00');
  assert.notEqual(b.attempt_no, a.attempt_no);
});

await check('run manual (slot null) tetap boleh berkali-kali', () => {
  upsertJob({ id: 'manual-job', command: 'echo x' });
  startAttempt('manual-job', null, null);
  startAttempt('manual-job', null, null);
  assert.equal(getAttempts('manual-job').length, 2, 'NULL tidak boleh saling bentrok di UNIQUE');
});

// ── Reconcile saat start ───────────────────────────────────────────────────
// Proses yang mati di tengah ninggalin row 'running' selamanya. Itu kebohongan
// yang sama kelasnya dengan "selesai palsu", cuma arahnya kebalik.

await check('reconcile menutup attempt running yang prosesnya sudah tidak ada', () => {
  upsertJob({ id: 'stale-job', command: 'echo x' });
  const a = startAttempt('stale-job', null, null);
  assert.equal(a.status, 'running');

  const closed = reconcileStaleAttempts('scheduler start: proses tidak lagi hidup');
  assert.ok(closed.some(r => r.job_id === 'stale-job'), 'attempt running harus ikut ditutup');

  const after = getLatestAttempt('stale-job');
  assert.notEqual(after.status, 'running');
  assert.equal(after.status, 'killed');
  assert.equal(after.exit_code, null, 'exit code tidak boleh dikarang');
  assert.ok(after.finished_at, 'finished_at harus terisi');
  assert.match(String(after.summary), /scheduler start/);
});

await check('startScheduler reconcile attempt nyangkut sebelum tick pertama', () => {
  upsertJob({ id: 'stale-on-start', command: 'echo x', schedule: '0 7 * * *' });
  startAttempt('stale-on-start', null, null);

  const reconciled = [];
  const at = new Date(2026, 11, 28, 3, 0, 0);
  const s = startScheduler({ tickMs: 60_000, now: () => at, onReconcile: (c) => reconciled.push(...c) });
  try {
    assert.ok(reconciled.some(r => r.jobId === 'stale-on-start'),
      'onReconcile harus melaporkan attempt yang ditutup saat start');
    assert.notEqual(getLatestAttempt('stale-on-start').status, 'running');
  } finally { s.stop(); }
});

// ── Zona waktu ─────────────────────────────────────────────────────────────

await check('slot memakai jam LOKAL, bukan UTC', () => {
  // 07:00 lokal harus jadi slot 07:00, apa pun offset mesinnya. Kalau ini
  // memakai getUTC*, di box UTC+7 slot 07:00 lokal tersimpan 00:00 — dan
  // dedup berbasis slot jadi tidak cocok dengan jadwal.
  const at = new Date(2026, 11, 28, 7, 0, 0); // konstruktor lokal
  const slot = slotKey('tz-job', at);
  assert.match(slot, /@2026-12-28T07:00$/, `dapat: ${slot}`);
});

console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
