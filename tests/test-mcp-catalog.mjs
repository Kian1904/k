// tests/test-mcp-catalog.mjs — Kontrak mcp/catalog (resolveCatalog + findInCatalog).
//
// Yang dites:
//   - entry tanpa env → yang url fix doang muncul
//   - entry requiresKey → hanya muncul kalau key ada
//   - entry dengan env → muncul lengkap
//   - findInCatalog by id
//   - file duplikat lama udah gak ada

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
function check(label, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${extra ? ' — ' + extra : ''}`); }
}
function finish() {
  console.log(`\n=== HASIL MCP-CATALOG: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.join(__dirname, '..');

const { CATALOG, resolveCatalog, findInCatalog } = await import('../mcp/catalog/index.js');

console.log('\n[1] Struktur catalog');
check('CATALOG berupa array', Array.isArray(CATALOG));
check('ada minimal 1 entry', CATALOG.length >= 1, `jumlah=${CATALOG.length}`);
check('tiap entry punya id', CATALOG.every(c => typeof c.id === 'string' && c.id.length > 0));
check('tiap entry punya envUrlVar', CATALOG.every(c => typeof c.envUrlVar === 'string' && c.envUrlVar.length > 0));

console.log('\n[2] resolveCatalog — env KOSONG (hanya no-auth url fix yang muncul)');
const empty = resolveCatalog({});
check('entry no-auth url fix muncul', empty.length >= 5, `dapat ${empty.length}`);
check('instabox tidak muncul (requiresKey)', !empty.some(c => c.id === 'instabox'), 'instabox muncul padahal butuh key');

console.log('\n[3] resolveCatalog — env TERISI');
const filled = resolveCatalog({ MCP_SERVER_URL: 'https://contoh.test/mcp' });
check('entry muncul (no-auth + yg url fix)', filled.length >= 5 && filled.every(c => c.url.length > 0), `dapat ${filled.length}`);
check('tiap entry punya id', filled.every(c => typeof c.id === 'string'));
check('tiap entry punya name', filled.every(c => typeof c.name === 'string'));
check('tiap entry punya description', filled.every(c => typeof c.description === 'string'));
check('apiKey null kalau env key kosong', filled.every(c => c.apiKey === null), 'ada yg bukan null');

console.log('\n[4] resolveCatalog — env API key ikut');
const withKey = resolveCatalog({
  MCP_INSTABOX_API_KEY: 'ibk_x',
  FIRECRAWL_API_KEY: 'fc-xxx',
});
check('instabox muncul (requiresKey + key ada)', withKey.some(c => c.id === 'instabox'));
check('apiKey kebaca', withKey.find(c => c.id === 'firecrawl')?.apiKey === 'fc-xxx');

console.log('\n[5] findInCatalog');
check('id ada → objek', findInCatalog('firecrawl')?.id === 'firecrawl');
check('id ngawur → null', findInCatalog('gak-ada') === null);

console.log('\n[6] Bersih-bersih file duplikat');
const dup = path.join(REPO_ROOT, 'mcp', 'catalog', 'mcp-catalog-index.js');
check('mcp-catalog-index.js (duplikat lama) udah dihapus', !fs.existsSync(dup));

finish();
