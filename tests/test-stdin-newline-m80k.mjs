/**
 * test-stdin-newline-m80k.mjs — M80k: Enter harus works di Termux/Android.
 *
 * BUG: Ink's parse-keypress cuma mengenali CR sebagai 'return'.
 *   - LF   → ink parse jadi 'enter'  → key.return false → Enter ga fires
 *   - CRLF → ink parse jadi string KOSONG → Enter ga fires
 * Termux on-screen keyboard kirim LF/CRLF → prompt ga submit,
 * `/model pick` ga jalan, user lihat "ga ada reaksi".
 *
 * Fix: normalizer stdin (src/core/stdin-normalize.ts) + isEnterKey() di Shell.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import path from 'node:path';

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

async function main() {
  const { createNormalizedStdin } = await import('../src/core/stdin-normalize.ts');

  await test('normalizer: LF → CR', async () => {
    const src = new PassThrough();
    const { stream, cleanup } = createNormalizedStdin(src);
    const got = [];
    stream.on('data', (d) => got.push(d.toString()));
    src.write('hai\n');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(got.join(''), 'hai\r', `dapat: ${JSON.stringify(got.join(''))}`);
    cleanup();
  });

  await test('normalizer: CRLF → satu CR (bukan dua Enter)', async () => {
    const src = new PassThrough();
    const { stream, cleanup } = createNormalizedStdin(src);
    const got = [];
    stream.on('data', (d) => got.push(d.toString()));
    src.write('hai\r\n');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(got.join(''), 'hai\r', `dapat: ${JSON.stringify(got.join(''))}`);
    cleanup();
  });

  await test('normalizer: CR tunggal tetap jadi CR (flush setelah 30ms)', async () => {
    const src = new PassThrough();
    const { stream, cleanup } = createNormalizedStdin(src);
    const got = [];
    stream.on('data', (d) => got.push(d.toString()));
    src.write('hai\r');
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(got.join(''), 'hai\r', `dapat: ${JSON.stringify(got.join(''))}`);
    cleanup();
  });

  await test('normalizer: stream punya isTTY + setRawMode (ink butuh)', async () => {
    const src = new PassThrough();
    src.isTTY = true;
    let rawSet = null;
    src.setRawMode = (b) => {
      rawSet = b;
    };
    const { stream, cleanup } = createNormalizedStdin(src);
    assert.equal(stream.isTTY, true, 'isTTY warisan');
    assert.equal(typeof stream.setRawMode, 'function');
    stream.setRawMode(true);
    assert.equal(rawSet, true, 'setRawMode diteruskan ke stream asli');
    cleanup();
  });

  await test('ink parser: hanya CR yang jadi "return" (bukti bug)', async () => {
    const require = createRequire(import.meta.url);
    const p = path.join(process.cwd(), 'node_modules/ink/build/parse-keypress.js');
    const mod = require(p);
    const pk = mod.default ?? mod;
    assert.equal(pk('\r').name, 'return', 'CR = return');
    assert.notEqual(pk('\n').name, 'return', 'LF bukan return → butuh normalizer');
  });

  await test('Shell: isEnterKey dipakai untuk submit + pilih picker', async () => {
    const src = fs.readFileSync('src/renderer/Shell.tsx', 'utf8');
    assert.ok(src.includes('function isEnterKey'), 'isEnterKey ada');
    assert.ok(
      src.includes('isEnterKey(key as { return?: boolean; name?: string })'),
      'isEnterKey dipakai',
    );
    // Semua pemakaian key.return harus DI DALAM isEnterKey (helper itu yg
    // boleh ngecek key.return polos).
    const outsideHelper = src
      .replace(/function isEnterKey[\s\S]*?\n}/, '')
      .match(/if \(key\.return\)/g) ?? [];
    assert.equal(outsideHelper.length, 0, 'tidak boleh ada key.return polos di luar isEnterKey');
  });

  await test('Shell: normalizer terpasang di startShell', async () => {
    const src = fs.readFileSync('src/renderer/Shell.tsx', 'utf8');
    assert.ok(src.includes('createNormalizedStdin'), 'normalizer di-import');
    assert.ok(src.includes('stdin: normalizedStdin'), 'stdin option ke ink render');
  });

  await test('bar status: label /model include model id', async () => {
    const src = fs.readFileSync('src/commands/model.ts', 'utf8');
    assert.ok(
      src.includes('`${chosen.label} · ${modelId}`'),
      'label = PROVIDER (key) · model-id',
    );
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
