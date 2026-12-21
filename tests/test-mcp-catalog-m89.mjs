// tests/test-mcp-catalog-m89.mjs — M89: Instabox MCP connector di catalog.
//
// Entry instabox: url publik https://api.instabox.sh/mcp, WAJIB API key dari
// env MCP_INSTABOX_API_KEY (requiresKey) — tanpa key entry tidak ditawarkan.
// Plus E2E /connect catalog add instabox → connections.json berisi apiKey.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

const { CATALOG, resolveCatalog, findInCatalog } = await import('../mcp/catalog/index.js');

// ── 1. Entry instabox ada di catalog ───────────────────────────────────────
const ibx = CATALOG.find((c) => c.id === 'instabox');
check('CATALOG punya entry instabox', !!ibx);
check('instabox url = api.instabox.sh/mcp', ibx?.url === 'https://api.instabox.sh/mcp', String(ibx?.url));
check('instabox envKeyVar = MCP_INSTABOX_API_KEY', ibx?.envKeyVar === 'MCP_INSTABOX_API_KEY', String(ibx?.envKeyVar));
check('instabox requiresKey = true', ibx?.requiresKey === true);
check('findInCatalog("instabox") → objek', findInCatalog('instabox')?.id === 'instabox');

// ── 2. Tanpa key → tidak ditawarkan ───────────────────────────────────────
const empty = resolveCatalog({});
check('env kosong → entry tanpa key + url fix muncul (no-auth)', empty.length >= 7, `${empty.length} entry`);
const noKey = resolveCatalog({ MCP_SERVER_URL: 'https://contoh.test/mcp' });
check('ktools + no-auth entries muncul', noKey.length >= 8 && noKey.some(c => c.id === 'ktools'));

// ── 3. Dengan key → muncul lengkap ────────────────────────────────────────
const withKey = resolveCatalog({ MCP_INSTABOX_API_KEY: 'ibk_test_123' });
check('dengan MCP_INSTABOX_API_KEY → instabox muncul', withKey.length >= 7 && withKey.some(c => c.id === 'instabox'));
check('apiKey instabox kebaca dari env', withKey[0]?.apiKey === 'ibk_test_123', String(withKey[0]?.apiKey));
check('name instabox = Instabox', withKey[0]?.name === 'Instabox');

// ── 4. URL override lewat MCP_INSTABOX_URL ────────────────────────────────
const override = resolveCatalog({ MCP_INSTABOX_API_KEY: 'x', MCP_INSTABOX_URL: 'https://proxy.contoh/mcp' });
check('MCP_INSTABOX_URL menimpa url default', override[0]?.url === 'https://proxy.contoh/mcp', String(override[0]?.url));

// dua-duanya siap → dua entry
const both = resolveCatalog({ MCP_SERVER_URL: 'https://contoh.test/mcp', MCP_INSTABOX_API_KEY: 'ibk_x' });
check('ktools + instabox + no-auth entries muncul', both.length >= 8 && both.some(c => c.id === 'instabox') && both.some(c => c.id === 'ktools'));

// ── 5. E2E: /connect catalog add instabox ─────────────────────────────────
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m89-'));
const prevHome = process.env.HOME;
const prevKey = process.env.MCP_INSTABOX_API_KEY;
process.env.HOME = TMP_HOME;
process.env.MCP_INSTABOX_API_KEY = 'ibk_e2e_key';
try {
  const { handleConnect } = await import('../src/commands/connect.ts');
  const changed = await handleConnect('catalog add instabox');
  check('/connect catalog add instabox → state berubah', changed === true);
  const file = path.join(TMP_HOME, '.kian_data', 'connections.json');
  check('connections.json dibuat', fs.existsSync(file));
  const store = JSON.parse(fs.readFileSync(file, 'utf8'));
  const conn = store.connections?.find((c) => c.name === 'Instabox');
  check('koneksi Instabox tersimpan (url + active)', conn?.url === 'https://api.instabox.sh/mcp' && conn?.active === true);
  check('koneksi Instabox bawa apiKey dari env', conn?.apiKey === 'ibk_e2e_key', String(conn?.apiKey));

  const changed2 = await handleConnect('catalog add instabox');
  check('add dua kali → false (udah ditambahkan)', changed2 === false);
} finally {
  process.env.HOME = prevHome;
  if (prevKey === undefined) delete process.env.MCP_INSTABOX_API_KEY; else process.env.MCP_INSTABOX_API_KEY = prevKey;
  try { fs.rmSync(TMP_HOME, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
