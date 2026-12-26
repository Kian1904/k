// Written by K'
// M112: headless runner contract — exit/status/no-progress.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'kian');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-headless-'));
const JOURNALS = path.join(HOME, 'journals');
fs.mkdirSync(JOURNALS, { recursive: true });

let pass = 0;
let fail = 0;
function check(label, fn) {
  try { fn(); pass++; console.log(`  PASS ${label}`); }
  catch (err) { fail++; console.log(`  FAIL ${label}: ${err.message}`); }
}
function run(args, timeoutMs = 10_000) {
  try {
    // Windows tidak bisa mengeksekusi file ber-shebang (`#!/usr/bin/env node`)
    // sebagai program — spawn('bin/kian') langsung ENOENT/EINVAL. Jalankan
    // lewat node yang sedang dipakai, dengan path CLI sebagai argumen pertama.
    // Ini bukan cuma soal Windows: jalur yang sama dipakai di semua OS, jadi
    // tidak ada cabang "kalau windows".
    const stdout = execFileSync(process.execPath, [CLI, ...args], {
      cwd: ROOT,
      env: { ...process.env, HOME },
      encoding: 'utf8',
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (err) {
    return { code: err.status ?? 99, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
  }
}

check('headless help is available', () => {
  const r = run(['run', '--headless', '--help']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /exit code/i);
});
check('missing instruction is a usage error', () => {
  const r = run(['run', '--headless']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /instruksi task kosong/i);
});
check('no-progress exits 1 with explicit reason, never success', () => {
  const r = run(['run', '--headless', '--task', 'do nothing', '--no-progress', '1', '--timeout', '5', '--journal-dir', JOURNALS]);
  assert.equal(r.code, 1, `${r.stdout}\n${r.stderr}`);
  assert.doesNotMatch(r.stdout, /^SELESAI:/m);
  assert.match(`${r.stdout}\n${r.stderr}`, /no-progress|gagal|failed/i);
});

console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
