/**
 * test-cli-help-m77.mjs — M77: index.js handle --help / --version.
 *
 * Akar masalah: `--help` tetep boot REPL → di CI (stdin bukan TTY) REPL
 * quit → "readline was closed" → exit 1 → job failure walau test suite hijau.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0;
let fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`ok   ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL ${name}: ${e.message}`);
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..');

function run(args) {
  return execFileSync(process.execPath, ['--import', 'tsx', 'index.js', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 30_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function main() {
  await test('--version: keluar dengan versi, tanpa boot REPL', async () => {
    const out = run(['--version']);
    assert.match(out, /\bv?\d+\.\d+\.\d+/, `versi ga muncul: ${out}`);
    assert.ok(!out.includes('readline was closed'), 'REPL tetep boot');
  });

  await test('--help: keluar dengan bantuan, tanpa boot REPL', async () => {
    const out = run(['--help']);
    assert.match(out, /Pakai:/, `bantuan ga muncul: ${out}`);
    assert.match(out, /--version/, 'opsi --version ga disebut');
    assert.ok(!out.includes('readline was closed'), 'REPL tetep boot');
  });

  await test('--help: daftar provider ditampilkan', async () => {
    const out = run(['--help']);
    assert.match(out, /Provider tersedia:/, 'daftar provider ga muncul');
  });

  await test('tanpa flag: tetep boot REPL (perilaku lama utuh)', async () => {
    // REPL tanpa TTY akan quit — yang penting bukan crash dengan error lain.
    try {
      execFileSync(process.execPath, ['--import', 'tsx', 'index.js'], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 15_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      const msg = `${e.stdout ?? ''}${e.stderr ?? ''}`;
      assert.ok(
        !msg.includes('ERR_MODULE_NOT_FOUND'),
        `module ga ketemu: ${msg.slice(0, 300)}`
      );
    }
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
