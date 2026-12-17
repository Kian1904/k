/**
 * test-env-providers-m80f.mjs — M80f: provider dari .env punya baseUrl valid.
 *
 * Akar bug: ensureEnvProviders mendaftarkan openrouter/mistral dengan
 * baseUrl kosong → fetch('') → "Invalid URL" → cascade gagal semua →
 * reply kosong.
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
  const src = fs.readFileSync('src/providers-registry.ts', 'utf8');

  await test('baseUrl default map ada untuk openrouter & mistral', async () => {
    assert.ok(src.includes('DEFAULT_BASE_URLS'), 'map ada');
    assert.match(src, /openrouter: 'https:\/\/openrouter\.ai\/api\/v1'/);
    assert.match(src, /mistral: 'https:\/\/api\.mistral\.ai\/v1'/);
  });

  await test('provider tanpa baseUrl dikenal → TIDAK didaftarkan', async () => {
    assert.match(src, /if \(!baseUrl\) continue/, 'skip tanpa baseUrl');
  });

  await test('runtime: semua provider aktif punya baseUrl valid', async () => {
    // dotenv wajib — tanpa itu env kosong → ga ada provider aktif.
    await import('dotenv/config');
    const { loadProviders } = await import('../src/providers-registry.ts');
    const ps = loadProviders().filter((p) => p.active && p.apiKey);
    assert.ok(ps.length > 0, 'minimal 1 provider aktif');
    const bad = ps.filter((p) => !/^https?:\/\//.test(p.baseUrl));
    assert.equal(bad.length, 0, `provider tanpa URL valid: ${bad.map((b) => b.name).join(',')}`);
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
