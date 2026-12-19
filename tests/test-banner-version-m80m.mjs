/**
 * test-banner-version-m80m.mjs — banner harus pakai versi package.json.
 *
 * Sebelumnya `banner('0.2.0', ...)` hardcoded di repl.js padahal
 * package.json = 0.3.0 → layar user selalu nampilin "KIANNNNN v0.2.0".
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log(`ok   ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name}: ${e.message}`); }
}

async function main() {
  await test('repl.js: banner tidak hardcode 0.2.0', async () => {
    const src = fs.readFileSync('src/repl.js', 'utf8');
    assert.ok(!src.includes("banner('0.2.0'"), 'masih ada banner(\'0.2.0\') hardcode');
    assert.ok(src.includes('banner(pkgVersion'), 'banner pakai versi dari package.json');
    assert.ok(src.includes("new URL('../package.json', import.meta.url)"), 'baca package.json');
  });

  await test('package.json: versi terbaca & bukan 0.2.0', async () => {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    assert.equal(typeof pkg.version, 'string');
    assert.notEqual(pkg.version, '0.2.0', 'package.json sudah 0.3.0');
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
