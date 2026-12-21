// tests/test-mcp-gh-fixes-m110.mjs — M110: tiga bug dari tes live 21 Des.
//
//  1. deteksi gh selalu gagal (stdio:'ignore' → null → .includes throw)
//  2. MCP client timeout ke SSE yang menahan stream (DeepWiki, Firecrawl)
//     + notifications/initialized + status per koneksi
//  3. /mcp add <id> ditolak (harus /mcp add catalog <id>)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

// ── 1. Deteksi gh ──────────────────────────────────────────────────────────
{
  const setupSrc = fs.readFileSync(path.join(ROOT, 'src', 'commands', 'setup.ts'), 'utf8');
  const gitSrc = fs.readFileSync(path.join(ROOT, 'src', 'core', 'git-context.ts'), 'utf8');
  check('setup.ts: tidak pakai stdio ignore utk gh --version', !/execFileSync\('gh', \['--version'\][^\n]*stdio: 'ignore'/.test(setupSrc));
  check('git-context.ts: tidak pakai stdio ignore utk gh --version', !/execFileSync\('gh', \['--version'\][^\n]*stdio: 'ignore'/.test(gitSrc));
  check('git-context.ts: gh auth pakai gh, bukan git', !gitSrc.includes("git(['auth', 'status']"));
  check('setup.ts: cek gh auth status', setupSrc.includes("['auth', 'status']"));

  // Fungsional: kalau gh ada di mesin ini, getRepoInfo().hasGh harus true.
  let ghExists = false;
  try {
    const out = execFileSync('gh', ['--version'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
    ghExists = out.includes('gh');
  } catch { ghExists = false; }

  if (ghExists) {
    const { getRepoInfo } = await import('../src/core/git-context.ts');
    const info = getRepoInfo(path.join(ROOT));
    check('getRepoInfo().hasGh = true (gh terinstall)', info?.hasGh === true, String(info?.hasGh));
  } else {
    console.log('  SKIP gh tidak terinstall di mesin ini — cek fungsional dilewati');
  }
}

// ── 2. SSE yang menahan stream ─────────────────────────────────────────────
{
  // Server SSE: kirim event JSON-RPC lalu TAHAN stream terbuka (seperti DeepWiki).
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      let msg = {};
      try { msg = JSON.parse(body); } catch { /* ignore */ }
      if (msg.id === undefined) { // notifikasi → 202 tanpa body
        res.writeHead(202);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      let result;
      if (msg.method === 'initialize') {
        result = { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'hold-open', version: '1' } };
      } else if (msg.method === 'tools/list') {
        result = { tools: [{ name: 'hold_tool', description: 'dari server yang nahan stream', inputSchema: { type: 'object', properties: {} } }] };
      } else {
        result = {};
      }
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\n\n`);
      // SENGAJA tidak menutup stream — tahan 30 detik
      setTimeout(() => { try { res.end(); } catch { /* ignore */ } }, 30000).unref?.();
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/mcp`;

  // Isi connections di HOME temp
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m110-gh-'));
  const prevHome = process.env.HOME;
  process.env.HOME = TMP;
  const reg = await import('../mcp/registry.js');
  reg.addConnection({ name: 'hold-open', url, active: true });

  const t0 = Date.now();
  const { discoverToolsWithStatus } = await import('../mcp/client.js');
  const disc = await discoverToolsWithStatus();
  const elapsed = Date.now() - t0;

  check('SSE nahan stream: selesai < 3 dtk (bukan timeout 15 dtk)', elapsed < 3000, `${elapsed}ms`);
  check('SSE nahan stream: tools dapat', disc.tools.some(t => t.name === 'hold_tool'), JSON.stringify(disc.tools.map(t => t.name)));
  check('status per koneksi ok', disc.statuses.some(s => s.name === 'hold-open' && s.ok === true && s.count === 1));

  // Server yang benar-benar mati → status gagal + alasan
  reg.addConnection({ name: 'mati', url: 'http://127.0.0.1:1/mcp', active: true });
  const disc2 = await discoverToolsWithStatus();
  const dead = disc2.statuses.find(s => s.name === 'mati');
  check('koneksi mati: status ok=false + alasan', dead && dead.ok === false && Boolean(dead.error), JSON.stringify(dead));

  server.close();
  process.env.HOME = prevHome;
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
}

// ── 3. /mcp add <id> ───────────────────────────────────────────────────────
{
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m110-add-'));
  const prevHome = process.env.HOME;
  process.env.HOME = TMP;
  try {
    const { handleConnect } = await import('../src/commands/connect.ts');
    const changed = await handleConnect('add exa');
    check('/mcp add exa → berhasil (dari catalog)', changed === true);
    const store = JSON.parse(fs.readFileSync(path.join(TMP, '.kian_data', 'connections.json'), 'utf8'));
    check('exa tersimpan di connections.json', store.connections.some(c => c.url.includes('mcp.exa.ai')));

    const again = await handleConnect('add exa');
    check('/mcp add exa dua kali → false', again === false);

    const bad = await handleConnect('add ngawur');
    check('/mcp add ngawur → false', bad === false);

    const custom = await handleConnect('add https://contoh.test/mcp');
    check('/mcp add <url> tetap jalan', custom === true);
  } finally {
    process.env.HOME = prevHome;
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
