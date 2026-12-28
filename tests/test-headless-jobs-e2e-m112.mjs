// tests/test-headless-jobs-e2e-m112.mjs
//
// Acceptance end-to-end: `kian run --headless` DIWIRE ke job journal.
//
// Kenapa test ini ada (dan bukan cuma test unit):
//   - Test lama cuma 3 kasus dan tidak pernah menyentuh jalur SUKSES. Klaim
//     "exit 0 hanya kalau journal terminal completed" jadi tidak pernah
//     dieksekusi — persis yang ditembak reviewer.
//   - jobs.ts (PR Theo) dan run-headless.ts (Ji) sebelumnya dua sistem
//     terpisah: library bagus, tapi CLI-nya tidak pernah mencatat attempt.
//
// Semua jalan offline: provider palsu lokal (tests/helpers/fake-provider.mjs),
// settings + config di direktori temp, jadi .settings.json / config.local.yaml
// user tidak pernah tersentuh.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startFakeProvider } from './helpers/fake-provider.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'kian');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-e2e-'));
const JOURNALS = path.join(TMP, 'journals');
fs.mkdirSync(JOURNALS, { recursive: true });

const provider = await startFakeProvider({
  behavior: 'script',
  // Jalur sukses harus lewat kerja nyata: baca sesuatu, baru `done`.
  // "ACTION: done" tanpa bukti selalu ditolak completion gate — itu perilaku
  // yang benar (tidak ada "selesai palsu"), bukan bug.
  script: [
    'REASONING: baca isi proyek dulu.\nACTION: read\nTARGET: package.json',
    'REASONING: sudah kubaca.\nACTION: done\nSUMMARY: nama paket di proyek ini adalah "k" versi 0.4.0.',
  ],
});

// Isolasi total: HOME sendiri, settings sendiri, routing sendiri.
const SETTINGS = path.join(TMP, 'settings.json');
fs.writeFileSync(SETTINGS, JSON.stringify([{
  name: 'fake',
  baseUrl: provider.baseUrl,
  apiKey: 'fake-key',
  model: 'fake-model',
  active: true,
}]), { mode: 0o600 });

const CONFIG = path.join(TMP, 'config.local.yaml');
fs.writeFileSync(CONFIG, [
  'routing:',
  '  primary: fake',
  '  cascade:',
  '    - fake',
  'models:',
  '  fake: fake-model',
  '',
].join('\n'));

const ENV = {
  ...process.env,
  HOME: TMP,
  KIAN_SETTINGS: SETTINGS,
  KIAN_CONFIG_LOCAL: CONFIG,
  JOURNAL: '1',
};

let pass = 0;
let fail = 0;
function check(label, fn) {
  try { fn(); pass++; console.log(`  PASS ${label}`); }
  catch (err) { fail++; console.log(`  FAIL ${label}: ${err.message}`); }
}
async function checkAsync(label, fn) {
  try { await fn(); pass++; console.log(`  PASS ${label}`); }
  catch (err) { fail++; console.log(`  FAIL ${label}: ${err.message}`); }
}
// ASYNC wajib: fake provider jalan di proses test ini. execFileSync akan
// memblokir event loop, jadi server HTTP-nya tidak pernah bisa menjawab dan
// task mati kena no-progress. Ini jebakan yang sempat bikin "jalur sukses"
// kelihatan gagal padahal cuma test-nya yang salah.
function run(args, timeoutMs = 90_000) {
  return new Promise((resolve) => {
    // Lewat node, bukan langsung bin/kian: file ber-shebang tidak bisa
    // dieksekusi sebagai program di Windows (ENOENT/EINVAL), dan cabang
    // "kalau windows" cuma bikin jalur Windows tidak pernah teruji sama
    // seperti Linux/macOS.
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: ROOT,
      env: ENV,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 99, stdout, stderr: `${stderr}\nspawn error: ${err.message}` });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code: code ?? (signal ? 99 : 0), stdout, stderr });
    });
  });
}
function attempts() {
  const db = new DatabaseSync(path.join(TMP, '.kian_data', 'kian.db'));
  try {
    return db.prepare('SELECT * FROM job_attempts ORDER BY id ASC').all();
  } finally { db.close(); }
}

// ── 1. Jalur SUKSES: exit 0 + attempt 'succeeded' + exit_code 0 ────────────
await checkAsync('success path exits 0 and records a succeeded attempt', async () => {
  provider.setScript([
    'REASONING: baca isi proyek dulu.\nACTION: read\nTARGET: package.json',
    'REASONING: sudah kubaca.\nACTION: done\nSUMMARY: nama paket di proyek ini adalah "k" versi 0.4.0.',
  ]);
  const r = await run(['run', '--headless', '--task', 'lihat isi proyek ini lalu sebutkan nama paketnya',
    '--job', 'e2e-ok', '--timeout', '60', '--no-progress', '30',
    '--journal-dir', JOURNALS, '--json']);

  assert.equal(r.code, 0, `exit=${r.code}\nstdout=${r.stdout}\nstderr=${r.stderr.slice(-800)}`);
  const payload = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(payload.ok, true);
  assert.equal(payload.status, 'completed');
  assert.equal(payload.jobId, 'e2e-ok');
  assert.ok(payload.attemptNo >= 1, `attemptNo=${payload.attemptNo}`);

  const rows = attempts().filter(a => a.job_id === 'e2e-ok');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'succeeded');
  assert.equal(rows[0].exit_code, 0);
  assert.ok(rows[0].finished_at, 'attempt harus ditutup');
  // log_path harus benar-benar tersimpan di row — kalau cuma ada di objek
  // return, jejak audit log-nya hilang begitu proses selesai.
  assert.ok(typeof rows[0].log_path === 'string' && rows[0].log_path.length > 0,
    `log_path tidak dipersist: ${rows[0].log_path}`);
  assert.ok(fs.existsSync(rows[0].log_path), `log tidak ada di disk: ${rows[0].log_path}`);
});

// ── 2. TIMEOUT: exit 124, status 'timeout', bukan 'failed' ─────────────────
await checkAsync('timeout exits 124 and is recorded as timeout, not failed', async () => {
  // Langkah 'slow' nyata dan unik tiap kali, jadi tidak kena guard anti-loop;
  // yang menghentikan task memang watchdog timeout.
  provider.setBehavior('slow');
  const r = await run(['run', '--headless', '--task', 'kerjakan tugas panjang ini',
    '--job', 'e2e-timeout', '--timeout', '4', '--no-progress', '300',
    '--journal-dir', JOURNALS, '--json']);

  assert.equal(r.code, 124, `exit=${r.code}\nstdout=${r.stdout}\nstderr=${r.stderr.slice(-800)}`);
  const payload = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(payload.exitCode, 124);
  assert.match(payload.reason, /timeout/i);

  const rows = attempts().filter(a => a.job_id === 'e2e-timeout');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'timeout', `status=${rows[0].status}`);
  assert.equal(rows[0].exit_code, 124);
});

// ── 3. --cwd tidak ada: exit 2, TIDAK ada attempt (argumen salah) ──────────
await checkAsync('missing --cwd exits 2 and records no attempt', async () => {
  provider.setBehavior('done');
  const r = await run(['run', '--headless', '--task', 'x',
    '--job', 'e2e-badcwd', '--cwd', path.join(TMP, 'tidak-ada'),
    '--journal-dir', JOURNALS, '--json']);

  assert.equal(r.code, 2, `exit=${r.code}\nstdout=${r.stdout}\nstderr=${r.stderr.slice(-400)}`);
  const rows = attempts().filter(a => a.job_id === 'e2e-badcwd');
  assert.equal(rows.length, 0, 'cwd salah bukan kegagalan task — jangan bikin attempt');
});

// ── 4. Guard klasifikasi: timeout ≠ killed ≠ failed ───────────────────────
await checkAsync('classifyExit memisahkan timeout, killed, dan failed', async () => {
  const { classifyExit, statusFromExit } = await import('../src/core/jobs.ts');

  // watchdog kita yang bunuh → timeout
  assert.equal(classifyExit(null, 'SIGTERM', true), 'timeout');
  assert.equal(classifyExit(124, null, false), 'timeout');

  // dibunuh dari luar (operator/OOM/OS) → killed, BUKAN timeout.
  // Ini yang bikin statistik retry bohong kalau salah kelas.
  assert.equal(classifyExit(null, 'SIGKILL', false), 'killed');
  assert.equal(classifyExit(null, 'SIGTERM', false), 'killed');

  // exit code biasa
  assert.equal(classifyExit(0), 'success');
  assert.equal(classifyExit(1), 'failed');
  assert.equal(classifyExit(null, null), 'failed');

  // status DB diturunkan dari kelas yang sama
  assert.equal(statusFromExit(0), 'succeeded');
  assert.equal(statusFromExit(1), 'failed');
  assert.equal(statusFromExit(124), 'timeout');
  assert.equal(statusFromExit(null, 'SIGKILL'), 'killed');
});

// ── 5. Tidak ada "selesai palsu": attempt failed TIDAK boleh exit_code 0 ───
await checkAsync('a failed attempt never carries exit_code 0', async () => {
  const rows = attempts();
  for (const row of rows) {
    if (row.status === 'succeeded') {
      assert.equal(row.exit_code, 0, `attempt ${row.id} succeeded tapi exit ${row.exit_code}`);
    } else {
      assert.notEqual(row.exit_code, 0, `attempt ${row.id} ${row.status} tapi exit_code 0`);
    }
  }
});

await provider.close();
console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
