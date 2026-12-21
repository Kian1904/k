// tests/test-mcp-catalog-m89.mjs — M89: Instabox MCP connector di catalog.
//
// Entry instabox: url publik https://api.instabox.sh/mcp, WAJIB API key dari
// env MCP_INSTABOX_API_KEY (requiresKey) — tanpa key entry tidak ditawarkan.
// Plus E2E /mcp add catalog instabox → connections.json berisi apiKey.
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
check('env kosong → no-auth url fix muncul, instabox tidak', empty.length >= 5 && !empty.some(c => c.id === 'instabox'), `${empty.length} entry`);

// ── 3. Dengan key → muncul lengkap ────────────────────────────────────────
const withKey = resolveCatalog({ MCP_INSTABOX_API_KEY: 'ibk_test_123' });
check('dengan MCP_INSTABOX_API_KEY → instabox muncul', withKey.some(c => c.id === 'instabox'));
const ibxKeyed = withKey.find(c => c.id === 'instabox');
check('apiKey instabox kebaca dari env', ibxKeyed?.apiKey === 'ibk_test_123', String(ibxKeyed?.apiKey));
check('name instabox = Instabox', ibxKeyed?.name === 'Instabox');

// ── 4. URL override lewat MCP_INSTABOX_URL ────────────────────────────────
const override = resolveCatalog({ MCP_INSTABOX_API_KEY: 'x', MCP_INSTABOX_URL: 'https://proxy.contoh/mcp' });
const overIbx = override.find(c => c.id === 'instabox');
check('MCP_INSTABOX_URL menimpa url default', overIbx?.url === 'https://proxy.contoh/mcp', String(overIbx?.url));

// ── 5. E2E: /mcp add catalog instabox ────────────────────────────────────
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m89-'));
const prevHome = process.env.HOME;
const prevKey = process.env.MCP_INSTABOX_API_KEY;
process.env.HOME = TMP_HOME;
process.env.MCP_INSTABOX_API_KEY = 'ibk_e2e_key';
try {
  const { handleConnect } = await import('../src/commands/connect.ts');
  const changed = await handleConnect('add catalog instabox');
  check('/mcp add catalog instabox → state berubah', changed === true);
  const file = path.join(TMP_HOME, '.kian_data', 'connections.json');
  check('connections.json dibuat', fs.existsSync(file));
  const store = JSON.parse(fs.readFileSync(file, 'utf8'));
  const conn = store.connections?.find((c) => c.name === 'Instabox');
  check('koneksi Instabox tersimpan (url + active)', conn?.url === 'https://api.instabox.sh/mcp' && conn?.active === true);
  check('koneksi Instabox bawa apiKey dari env', conn?.apiKey === 'ibk_e2e_key', String(conn?.apiKey));

  const changed2 = await handleConnect('add catalog instabox');
  check('add dua kali → false (udah ditambahkan)', changed2 === false);
} finally {
  process.env.HOME = prevHome;
  if (prevKey === undefined) delete process.env.MCP_INSTABOX_API_KEY; else process.env.MCP_INSTABOX_API_KEY = prevKey;
  try { fs.rmSync(TMP_HOME, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
