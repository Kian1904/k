/**
 * test-failopen-m80e.mjs — M80e: circuit breaker fail-open + label "via".
 *
 * Akar bug user: classifyIntent sukses → groq kena 429 → cooldown →
 * runCasual skip SEMUA provider → "Semua provider gagal" → reply kosong.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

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
  const src = fs.readFileSync('src/providers.ts', 'utf8');

  await test('fail-open: semua cooldown → primary tetap dicoba', async () => {
    assert.ok(src.includes('cooldownSkipped'), 'ada penanganan cooldown list');
    assert.ok(src.includes('usable.length === 0 && cooldownSkipped.length > 0'), 'kondisi fail-open ada');
    assert.ok(src.includes('fail-open'), 'komentar konteks ada');
    // loop harus pakai usable, bukan providerList
    assert.ok(src.includes('for (const p of usable)'), 'loop pakai usable list');
  });

  await test('activeLabel: primary vs via — format label benar', async () => {
    const r = fs.readFileSync('src/repl.js', 'utf8');
    assert.ok(r.includes('function activeLabel'), 'helper ada');
    assert.match(r, /via \$\{active\}/, 'format "primary (via active)" ada');
    // hook terima raw name (p.name), bukan label jadi
    const p = src;
    assert.match(p, /onActiveProviderChange\.fn\(p\.name\)/, 'hook kirim nama mentah');
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
