/**
 * test-packaging-tsx-m80n.mjs — tsx harus dependency biasa (bukan devDependency).
 *
 * `bin/kian` bergantung pada `tsx/esm/api` untuk memuat layer TUI (.tsx).
 * Kalau tsx cuma devDependency, install produksi (`npm install --omit=dev`
 * atau install dari tarball) → `kian` mati dengan ERR_MODULE_NOT_FOUND.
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
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));

  await test('tsx ada di dependencies (bukan devDependencies)', async () => {
    assert.ok(pkg.dependencies?.tsx, 'tsx harus jadi dependency biasa');
    assert.equal(pkg.devDependencies?.tsx, undefined, 'tsx tidak boleh di devDependencies');
  });

  await test('bin/kian memang butuh tsx', async () => {
    const bin = fs.readFileSync('bin/kian', 'utf8');
    assert.ok(bin.includes("from 'tsx/esm/api'"), 'bin/kian import tsx/esm/api');
  });

  await test('dependencies lengkap untuk runtime', async () => {
    for (const dep of ['chalk', 'dotenv', 'ink', 'react', 'tsx']) {
      assert.ok(pkg.dependencies?.[dep], `${dep} harus dependency runtime`);
    }
  });

  await test('scripts.start juga butuh tsx (konsisten)', async () => {
    assert.ok(String(pkg.scripts?.start ?? '').includes('tsx'), 'npm start pakai tsx');
  });

  await test('files[] tidak memotong src (tsx code ikut ter-publish)', async () => {
    assert.ok(Array.isArray(pkg.files) && pkg.files.includes('src/'), 'src/ harus di files');
    assert.ok(pkg.files.includes('bin/'), 'bin/ harus di files');
    assert.ok(pkg.files.includes('index.js'), 'index.js harus di files');
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
