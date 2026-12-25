// tests/test-mcp-info-m111.mjs — M111: /mcp info <id|name>.
//
// Kasus yang dilindungi:
//  a. id catalog menemukan koneksi yang name-nya beda dari id/name catalog
//     (dicocokkan lewat URL), bukan error "gak ketemu".
//  b. name koneksi tetap jalan, case-insensitive.
//  c. id catalog yang belum terpasang menampilkan info + "belum terpasang",
//     bukan error.
//  d. id ngawur error dan menyebut id catalog yang tersedia.
//  e. output memuat nama tool dari cache dan TIDAK memuat apiKey; deskripsi
//     panjang dipotong.
//  f. cache tools kosong menulis eksplisit "tools belum ter-discovery".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let pass = 0;
let fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) {
    pass++;
    console.log(`  PASS ${label}`);
  } else {
    fail++;
    console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`);
  }
};

async function runInfo(handleMcp, arg) {
  const lines = [];
  const origLog = console.log;
  console.log = (...args) => lines.push(args.map((a) => String(a)).join(' '));
  try {
    await handleMcp(arg);
  } finally {
    console.log = origLog;
  }
  return lines.join('\n');
}

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-mcp-info-'));
  const prevHome = process.env.HOME;
  process.env.HOME = base;

  try {
    const { handleMcp } = await import('../src/commands/mcp.ts');
    const { addConnection, updateTools } = await import('../mcp/registry.js');

    // Koneksi dengan name beda dari id catalog ("Firecrawl" vs "firecrawl").
    addConnection({
      name: 'Firecrawl',
      url: 'https://mcp.firecrawl.dev/v2/mcp',
      active: true,
      apiKey: 'super-secret-key-m111',
    });
    updateTools('Firecrawl', [
      { name: 'firecrawl_search', description: `Cari web ${'x'.repeat(200)}` },
      { name: 'firecrawl_scrape' },
    ]);

    // Koneksi yang name-nya beda jauh dari entry catalog, dicocokkan lewat URL.
    addConnection({
      name: 'Docs Library',
      url: 'https://mcp.context7.com/mcp',
      active: true,
    });
    updateTools('Docs Library', [{ name: 'context7_fetch' }]);

    // a. id catalog -> koneksi dengan name berbeda (match lewat URL).
    const byId = await runInfo(handleMcp, 'info context7');
    check('a. info id context7 menemukan koneksi "Docs Library"', byId.includes('Docs Library'), byId.slice(0, 240));
    check('a. tool cache koneksi itu ikut muncul', byId.includes('context7_fetch'));
    check('a. bukan status "belum terpasang"', !byId.includes('belum terpasang'));

    // b. name koneksi, case-insensitive.
    const byName = await runInfo(handleMcp, 'info FIRECRAWL');
    check('b. info name FIRECRAWL menemukan koneksi Firecrawl', byName.includes('Firecrawl'));
    check('b. tool cache Firecrawl muncul', byName.includes('firecrawl_search') && byName.includes('firecrawl_scrape'));
    check('b. bukan status "belum terpasang"', !byName.includes('belum terpasang'));

    // c. id catalog belum terpasang -> info catalog + status, bukan error.
    const uninstalled = await runInfo(handleMcp, 'info deepwiki');
    check('c. catalog belum terpasang tampilkan status', uninstalled.includes('belum terpasang'));
    check('c. nama catalog ikut tampil', uninstalled.includes('DeepWiki (Cognition/Devin)'));
    check('c. petunjuk /mcp add <id> ada', uninstalled.includes('/mcp add deepwiki'));
    check('c. bukan error "gak ketemu"', !uninstalled.includes('gak ketemu'));

    // d. id ngawur -> error + daftar id catalog tersedia.
    const missing = await runInfo(handleMcp, 'info id-ngawur-m111');
    check('d. id ngawur menghasilkan error', missing.includes('gak ketemu'));
    check('d. menyebut "Id catalog tersedia"', missing.includes('Id catalog tersedia'));
    check('d. daftar id catalog memuat firecrawl/context7', missing.includes('firecrawl') && missing.includes('context7'));

    // e. tool name dari cache tercetak, apiKey tidak; deskripsi panjang dipotong.
    // Pakai output koneksi Firecrawl (punya deskripsi 200 karakter), bukan
    // output context7 yang tool-nya tanpa deskripsi.
    const firecrawlOut = await runInfo(handleMcp, 'info firecrawl');
    check('e. output memuat nama tool cache Firecrawl', firecrawlOut.includes('firecrawl_search') && firecrawlOut.includes('firecrawl_scrape'));
    check('e. output tidak memuat apiKey', !firecrawlOut.includes('super-secret-key-m111'));
    check('e. deskripsi panjang dipotong (ada ellipsis)', firecrawlOut.includes('…'));
    check('e. deskripsi panjang tidak utuh', !firecrawlOut.includes('x'.repeat(200)));

    // f. cache tools kosong -> pesan eksplisit + saran rediscover.
    addConnection({ name: 'EmptyTools', url: 'https://example.test/mcp', active: true });
    const empty = await runInfo(handleMcp, 'info EmptyTools');
    check('f. tools kosong: pesan belum ter-discovery', empty.includes('tools belum ter-discovery'));
    check('f. tools kosong: saran rediscover', empty.includes('rediscover'));
  } finally {
    process.env.HOME = prevHome;
    try {
      fs.rmSync(base, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }

  console.log(`\n=== HASIL MCP INFO M111: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}

await main();