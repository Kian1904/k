/**
 * test-windows-pitfalls.mjs — guard pola yang bikin CI Windows merah (M74).
 *
 * Fakta: `new URL(import.meta.url).pathname` di Windows = "/D:/a/k/k/..."
 * (leading slash + drive letter). Kalau dipake ke path.join → "D:\D:\a\k\k\..."
 * → ENOENT. Pola ini SUDAH bikin 2 CI run merah (M72/M73). Jadi sekarang
 * dicek otomatis: kalau ada yang pakai pola itu, test ini gagal.
 *
 * Aturan: pakai fileURLToPath(import.meta.url) untuk path absolut.
 */
import assert from 'node:assert/strict';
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

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(mjs|js|ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

async function main() {
  await test('guard: ga ada file yang pakai URL.pathname untuk path absolut', async () => {
    const files = [
      ...walk(path.join(repoRoot, 'tests')),
      ...walk(path.join(repoRoot, 'src')),
    ];
    const offenders = [];
    const self = path.relative(repoRoot, fileURLToPath(import.meta.url));
    for (const f of files) {
      const rel = path.relative(repoRoot, f);
      if (rel === self) continue; // file ini memang nyebut polanya (kDoc)
      const raw = fs.readFileSync(f, 'utf8');
      if (raw.includes('new URL(import.meta.url).pathname')) {
        offenders.push(rel);
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `pakai URL.pathname (Windows jadi path dobel): ${offenders.join(', ')} — pakai fileURLToPath`
    );
  });

  await test('guard: fileURLToPath tersedia di file yang butuh path absolut', async () => {
    // sanity: fileURLToPath di platform ini menghasilkan path valid
    const p = fileURLToPath(import.meta.url);
    assert.ok(fs.existsSync(p), 'fileURLToPath ga menghasilkan path yang ada');
    assert.ok(!p.startsWith('/D:'), 'path harus native, bukan URL-ish');
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
