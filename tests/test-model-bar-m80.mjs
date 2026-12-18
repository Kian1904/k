/**
 * test-model-bar-m80.mjs — M80: bar atas/bawah real-time + xkiro dibuang.
 *
 * Akar masalah user: /model ganti provider tapi bar bawah stuck "xKiro";
 * openrouter/mistral di-skip padahal key-nya ada di .env; xkiro masih
 * nongol di banner & bar padahal udah dibuang.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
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
  const src = fs.readFileSync('src/providers-registry.ts', 'utf8');

  await test('xkiro tidak ada di seed DEFAULT_PROVIDERS', async () => {
    const seedBlock = src.slice(src.indexOf('DEFAULT_PROVIDERS'), src.indexOf('EXCLUDED_PROVIDERS'));
    assert.ok(!seedBlock.includes('name: "xkiro"'), 'xkiro masih di seed');
    assert.ok(src.includes("EXCLUDED_PROVIDERS = new Set(['xkiro'"), 'EXCLUDED_PROVIDERS harus exclude xkiro');
    assert.ok(src.includes("ensureEnvProviders"), '.env providers harus didaftarkan');
    assert.ok(src.includes("EXCLUDED_PROVIDERS.has(name)"), 'exclusion harus diterapkan di ensureEnvProviders');
  });

  await test('registry: exclude diterapkan + env providers ikut (simulasi)', async () => {
    // Evaluasi fungsi ensureEnvProviders secara terisolasi
    let block = src.match(/function ensureEnvProviders[\s\S]*?\n\}/)?.[0];
    assert.ok(block, 'fungsi ga ketemu');
    // Strip TS annotations biar bisa dievaluasi sebagai plain JS
    block = block
      .replace(/: string\[\]/g, '')
      .replace(/: Set<string>/g, '')
      .replace(/: string/g, '')
      .replace(/: ProviderConfig\[\]/g, '')
      .replace(/: ProviderConfig/g, '')
      .replace(/: Record<string, string>/g, '');
    const sandbox = { process: { env: { NVIDIA_API_KEY: 'k1', OPENROUTER_API_KEY: 'k2', XKIRO_API_KEY: 'k3', TAVILY_API_KEY: 'k4', MCP_X_API_KEY: 'k5' } } };
    const fn = new Function('process', `
      const EXCLUDED_PROVIDERS = new Set(['xkiro', 'xkiro-coder']);
      const DEFAULT_BASE_URLS = {
        openrouter: 'https://openrouter.ai/api/v1',
        mistral: 'https://api.mistral.ai/v1',
        groq: 'https://api.groq.com/openai/v1',
        nvidia: 'https://integrate.api.nvidia.com/v1',
      };
      ${block}; return ensureEnvProviders([
      { name: 'nvidia', baseUrl: '', apiKey: 'k1', model: '', active: true },
    ]);`);
    const out = fn(sandbox.process);
    const names = out.map((p) => p.name);
    assert.ok(!names.includes('xkiro'), `xkiro harus di-exclude: ${names}`);
    assert.ok(!names.includes('tavily'), 'search tool harus di-exclude');
    assert.ok(!names.includes('mcp-x'), 'MCP_* harus di-exclude');
    assert.ok(names.includes('openrouter'), 'provider .env lain harus masuk');
    assert.equal(names.length, 2, `nvidia + openrouter saja: ${names}`);
  });

  await test('providers.ts: hook onActiveProviderChange terpasang di success & fail-all', async () => {
    const p = fs.readFileSync('src/providers.ts', 'utf8');
    assert.ok(p.includes('export const onActiveProviderChange'), 'hook harus diekspor');
    assert.match(p, /changed && onActiveProviderChange\.fn/, 'success path harus memicu hook saat provider berubah');
    assert.match(p, /hadProvider && onActiveProviderChange\.fn/, 'fail-all path harus memicu reset');
  });

  await test('repl.js: /model harus update shell state (updateModelLabel)', async () => {
    const r = fs.readFileSync('src/repl.js', 'utf8');
    assert.ok(r.includes('function updateModelLabel'), 'updater harus ada');
    // M80l: provider di-push sebagai KEY (bukan label) supaya picker bisa
    // nandain "← dipakai"; model label tetap masuk ke state.model.
    assert.ok(
      r.includes('shell.api.setState({ model: label, provider: providerKey || label })'),
      'harus push model+provider (key) ke shell (M80c/M80l)',
    );
    assert.ok(r.includes('wireProviderHook'), 'hook failover harus di-wire di boot');
    assert.ok(r.includes("onActiveProviderChange.fn ="), 'hook harus terdaftar');
    // fallback label bukan hardcoded xKiro lagi
    assert.ok(!r.includes("'xKiro / DeepSeek-v4-Pro'"), 'fallback hardcoded xkiro harus hilang');
  });

  await test('commands/model.ts: /model memanggil updateModelLabel', async () => {
    const c = fs.readFileSync('src/commands/model.ts', 'utf8');
    assert.match(c, /updateModelLabel\?\.\(/, '/model harus update bar real-time');
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
