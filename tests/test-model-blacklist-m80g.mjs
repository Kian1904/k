/**
 * test-model-blacklist-m80g.mjs — M80g: blacklist model permanen.
 *
 * User: "GW GA SUKA MODEL NVIDIA, BLOCK AND FUCKING BLACKLIST THAT".
 * Semua model prefix `nvidia/` diblokir — provider-nya dimatikan ATAU
 * diganti model lain (fallback), tapi model terlarang TIDAK BOLEH dipakai.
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
  const { isBlacklisted, DEFAULT_BLACKLIST_PATTERNS } = await import('../src/core/model-blacklist.ts');

  await test('default blacklist: semua prefix nvidia/', async () => {
    assert.ok(DEFAULT_BLACKLIST_PATTERNS.includes('nvidia/'));
    assert.equal(isBlacklisted('nvidia/nemotron-3-ultra-550b-a55b'), true);
    assert.equal(isBlacklisted('nvidia/nemotron-3-ultra-550b-a55b:free'), true);
    assert.equal(isBlacklisted('NVIDIA/anything'), true, 'case-insensitive');
  });

  await test('model non-nvidia TIDAK diblokir', async () => {
    for (const m of [
      'mistralai/mistral-large-2512',
      'qwen/qwen4-35b-a3b',
      'poolside/laguna-xs-2.1',
      'qwen/qwen3.8-27b',
      'mistral-small-latest',
    ]) {
      assert.equal(isBlacklisted(m), false, `${m} harusnya boleh`);
    }
  });

  await test('model kosong / prefix partial bukan nvidia → aman', async () => {
    assert.equal(isBlacklisted(''), false);
    assert.equal(isBlacklisted('my-nvidia/model'), false);
  });

  await test('registry: blacklist jalan TERAKHIR (setelah semua override)', async () => {
    const src = fs.readFileSync('src/providers-registry.ts', 'utf8');
    assert.ok(src.includes('function applyModelBlacklist'), 'fungsi blacklist ada');
    // applyModelBlacklist harus dipanggil SETELAH applyEnvOverrides & applyConfigModelOverrides
    const envIdx = src.indexOf('applyEnvOverrides(');
    const blIdx = src.indexOf('applyModelBlacklist(');
    assert.ok(envIdx !== -1 && blIdx !== -1);
    // Di setiap return path loadProviders, applyModelBlacklist harus dipanggil
    // SETELAH applyEnvOverrides & applyConfigModelOverrides.
    // Di dalam loadProviders: urutan harus override → blacklist.
    const lp = src.slice(src.indexOf('export function loadProviders'), src.indexOf('function applyEnvOverrides'));
    const iEnv = lp.indexOf('applyEnvOverrides(');
    const iCfg = lp.indexOf('applyConfigModelOverrides(');
    const iBl = lp.indexOf('applyModelBlacklist(');
    assert.ok(iBl !== -1, 'loadProviders harus memanggil applyModelBlacklist');
    assert.ok(iBl > iEnv, 'blacklist harus setelah applyEnvOverrides');
    assert.ok(iBl > iCfg, 'blacklist harus setelah applyConfigModelOverrides');
    // Dan pastikan loadProviders memanggilnya (bukan fungsi mati)
    assert.match(src, /applyModelBlacklist\(seeded2\)/);
    assert.match(src, /applyModelBlacklist\(parsed2\)/);
  });

  await test('runtime: model aktif tidak ada yang terlarang', async () => {
    await import('dotenv/config');
    const { loadProviders } = await import('../src/providers-registry.ts');
    const { patterns } = (await import('../src/core/model-blacklist.ts')).readBlacklistConfig();
    // Environment-independent: di CI ga ada .env → 0 provider aktif (valid).
    const active = loadProviders().filter((p) => p.active);
    for (const p of active) {
      assert.equal(
        isBlacklisted(p.model, patterns),
        false,
        `provider ${p.name} masih pakai model terlarang: ${p.model}`,
      );
    }
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
