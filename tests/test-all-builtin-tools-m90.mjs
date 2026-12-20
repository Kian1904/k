// tests/test-all-builtin-tools-m90.mjs — M90: SEMUA built-in tool agent diuji E2E.
//
// Tiap action di tool registry (18 action + done) dijalankan lewat runTask asli
// + mock provider (scripted), lalu yang dicek = EFEK NYATA (file, dir, db,
// output) — bukan cuma "reply-nya keparse".
//
// Yang butuh jaringan ditembak lewat fetch stub (serper + example.test), jadi
// deterministik. `delegate` pakai CLI `qwen` palsu di PATH (skip di win32).
// `python` di-skip kalau runtime tidak ada (mis. Windows CI).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dns from 'node:dns';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m90-'));
process.env.HOME = TMP_HOME;
process.env.K_STREAM = '0';

const { runTask } = await import('../src/run-task.ts');
const { listTools } = await import('../src/core/tool-registry.ts');
const { startMockMcpServer } = await import('./helpers/mock-mcp-server.mjs');

let pass = 0, fail = 0, skipped = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));
const skip = (l) => { skipped++; console.log(`  SKIP ${l}`); };

function hasPython() {
  const sep = process.platform === 'win32' ? ';' : ':';
  const dirs = (process.env.PATH || '').split(sep).filter(Boolean);
  const names = process.platform === 'win32' ? ['python.exe', 'python3.exe', 'python'] : ['python3', 'python'];
  for (const dir of dirs) for (const n of names) {
    const full = path.join(dir, n);
    try { fs.accessSync(full, fs.constants.X_OK); } catch { continue; }
    try { execFileSync(full, ['--version'], { stdio: 'ignore', timeout: 5000 }); return true; } catch { /* stub */ }
  }
  return false;
}
const pythonAvailable = hasPython();

async function makeServer(replies) {
  let i = 0;
  const requests = [];
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      requests.push(b);
      const content = replies[Math.min(i, replies.length - 1)];
      i++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { srv, requests, url: `http://127.0.0.1:${srv.address().port}/v1` };
}

function useMock(url) {
  fs.writeFileSync(SETTINGS, JSON.stringify([{ name: 'mock', baseUrl: url, apiKey: 'x', model: 'm', active: true }]));
}

async function captureStdout(fn) {
  const chunks = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...args) => { chunks.push(String(chunk)); return orig(chunk, ...args); };
  try {
    const result = await fn();
    return { result, stdout: chunks.join('') };
  } finally {
    process.stdout.write = orig;
  }
}

const realSettings = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
const askApproval = async () => ({ approved: true, condition: null });
const noop = () => {};

async function run(instruction, tools = []) {
  const origCwd = process.cwd();
  process.chdir(TMP_HOME);
  try {
    return await captureStdout(() => runTask(instruction, null, tools, null, { tasks: 0, actions: 0 }, noop, noop, () => false, askApproval, null));
  } finally {
    process.chdir(origCwd);
  }
}

async function scenario(replies, instruction, tools = []) {
  const s = await makeServer(replies);
  useMock(s.url);
  const out = await run(instruction, tools);
  s.srv.close();
  return out;
}

const W = (target, content) => `REASONING: tulis\nACTION: write\nTARGET: ${target}\n===CONTENT_START===\n${content}\n===CONTENT_END===`;
const E = (target, content) => `REASONING: edit\nACTION: edit\nTARGET: ${target}\n===CONTENT_START===\n${content}\n===CONTENT_END===`;
const A = (target, content) => `REASONING: append\nACTION: append\nTARGET: ${target}\n===CONTENT_START===\n${content}\n===CONTENT_END===`;
const R = (target) => `REASONING: baca\nACTION: read\nTARGET: ${target}`;
const LD = (target) => `REASONING: lihat isi dir\nACTION: list_dir\nTARGET: ${target}`;
const DONE = 'REASONING: beres\nACTION: done\nSUMMARY: Selesai.';

try {
  const allNames = listTools().map((t) => t.name);
  check('registry punya 23 tool (22 action + done)', allNames.length === 23);

  // ── 1. write ─────────────────────────────────────────────────────────────
  {
    const { stdout } = await scenario([W('m90-w.txt', 'isi write'), R('m90-w.txt'), DONE], 'Bikin file m90-w.txt');
    check('write: file dibuat dengan isi benar', fs.readFileSync(path.join(TMP_HOME, 'm90-w.txt'), 'utf8').includes('isi write'));
    check('write: stdout nyebut sukses', /write|ditulis|berhasil/i.test(stdout));
  }

  // ── 2. read ──────────────────────────────────────────────────────────────
  {
    fs.writeFileSync(path.join(TMP_HOME, 'm90-r.txt'), 'baris satu\nbaris dua\n');
    const { stdout } = await scenario([R('m90-r.txt'), DONE], 'Baca file m90-r.txt');
    check('read: isi file tampil di output', stdout.includes('baris satu') && stdout.includes('baris dua'));
  }

  // ── 3. list_dir ──────────────────────────────────────────────────────────
  {
    const { stdout } = await scenario([LD('.'), DONE], 'List isi direktori');
    check('list_dir: nama file muncul di output', stdout.includes('m90-r.txt'));
  }

  // ── 4. edit ──────────────────────────────────────────────────────────────
  {
    fs.writeFileSync(path.join(TMP_HOME, 'm90-e.txt'), 'isi lama\n');
    await scenario([E('m90-e.txt', 'isi baru'), R('m90-e.txt'), DONE], 'Ganti isi m90-e.txt jadi isi baru');
    const cur = fs.readFileSync(path.join(TMP_HOME, 'm90-e.txt'), 'utf8');
    check('edit: isi file terganti', cur.includes('isi baru') && !cur.includes('isi lama'));
  }

  // ── 5. append ────────────────────────────────────────────────────────────
  {
    fs.writeFileSync(path.join(TMP_HOME, 'm90-a.txt'), 'awal\n');
    await scenario([A('m90-a.txt', 'tambahan'), R('m90-a.txt'), DONE], 'Tambah isi ke m90-a.txt');
    const cur = fs.readFileSync(path.join(TMP_HOME, 'm90-a.txt'), 'utf8');
    check('append: isi lama tetap + tambahan masuk', cur.includes('awal') && cur.includes('tambahan'));
  }

  // ── 6. mkdir ─────────────────────────────────────────────────────────────
  {
    await scenario(['REASONING: bikin dir\nACTION: mkdir\nTARGET: m90-dir', DONE], 'Bikin direktori m90-dir');
    check('mkdir: direktori dibuat', fs.existsSync(path.join(TMP_HOME, 'm90-dir')) && fs.statSync(path.join(TMP_HOME, 'm90-dir')).isDirectory());
  }

  // ── 7. delete ────────────────────────────────────────────────────────────
  {
    fs.writeFileSync(path.join(TMP_HOME, 'm90-del.txt'), 'hapus aku');
    await scenario(['REASONING: hapus\nACTION: delete\nTARGET: m90-del.txt', DONE], 'Hapus file m90-del.txt');
    check('delete: file kehapus', !fs.existsSync(path.join(TMP_HOME, 'm90-del.txt')));
  }

  // ── 8. rename ────────────────────────────────────────────────────────────
  {
    fs.writeFileSync(path.join(TMP_HOME, 'm90-ren.txt'), 'isi rename');
    await scenario(['REASONING: rename\nACTION: rename\nTARGET: m90-ren.txt\nDEST: m90-ren2.txt', DONE], 'Rename m90-ren.txt ke m90-ren2.txt');
    check('rename: nama lama hilang, nama baru ada', !fs.existsSync(path.join(TMP_HOME, 'm90-ren.txt')) && fs.existsSync(path.join(TMP_HOME, 'm90-ren2.txt')));
  }

  // ── 9. move ──────────────────────────────────────────────────────────────
  {
    fs.writeFileSync(path.join(TMP_HOME, 'm90-mov.txt'), 'isi move');
    fs.mkdirSync(path.join(TMP_HOME, 'm90-tujuan'), { recursive: true });
    await scenario(['REASONING: pindah\nACTION: move\nTARGET: m90-mov.txt\nDEST: m90-tujuan/m90-mov.txt', DONE], 'Pindahkan m90-mov.txt ke m90-tujuan');
    check('move: file pindah ke tujuan', fs.existsSync(path.join(TMP_HOME, 'm90-tujuan', 'm90-mov.txt')) && !fs.existsSync(path.join(TMP_HOME, 'm90-mov.txt')));
  }

  // ── 10. bash ─────────────────────────────────────────────────────────────
  {
    const { stdout } = await scenario(['REASONING: bash\nACTION: bash\nCOMMAND: echo M90_BASH_OK', DONE], 'Jalankan echo M90_BASH_OK');
    check('bash: command jalan, output tampil', stdout.includes('M90_BASH_OK'));
  }

  // ── 11. python ───────────────────────────────────────────────────────────
  if (!pythonAvailable) {
    skip('python action (runtime python tidak ada)');
  } else {
    const { stdout } = await scenario(['REASONING: python\nACTION: python\nCODE: |\n  print(6 * 7)', DONE], 'Hitung 6*7 pakai python');
    check('python: kode jalan, hasil 42 tampil', stdout.includes('42'));
  }

  // ── 12. node ─────────────────────────────────────────────────────────────
  {
    const { stdout } = await scenario(['REASONING: node\nACTION: node\nCODE: |\n  console.log(6 * 7)', DONE], 'Hitung 6*7 pakai node');
    check('node: kode jalan, hasil 42 tampil', stdout.includes('42'));
  }

  // ── 13. remember ─────────────────────────────────────────────────────────
  {
    await scenario(['REASONING: ingat\nACTION: remember\nKEY: m90_warna\nVALUE: biru', DONE], 'Ingat kalau warna favorit biru');
    const db = await import('../src/db.ts');
    const dec = db.getAllDecisions().find((d) => d.key === 'm90_warna');
    check('remember: decision tersimpan di db', dec?.value === 'biru');
  }

  // ── 14. chat ─────────────────────────────────────────────────────────────
  {
    const { stdout } = await scenario(['REASONING: balas\nACTION: chat\nREPLY: Halo dari chat M90', DONE], 'Halo');
    check('chat: reply tampil di output', stdout.includes('Halo dari chat M90'));
  }

  // ── 15. delegate (fake qwen CLI di PATH; skip di Windows) ────────────────
  if (process.platform === 'win32') {
    skip('delegate action (fake CLI PATH tidak diuji di win32)');
  } else {
    const binDir = path.join(TMP_HOME, 'bin-m90');
    fs.mkdirSync(binDir, { recursive: true });
    const fake = path.join(binDir, 'qwen');
    fs.writeFileSync(fake, '#!/bin/sh\necho \'{"summary":"delegated-ok-m90","artifacts":[],"changed_files":[],"tests":[],"tests_passed":true}\'\n');
    fs.chmodSync(fake, 0o755);
    const oldPath = process.env.PATH;
    process.env.PATH = `${binDir}${path.delimiter}${oldPath}`;
    try {
      const { stdout } = await scenario(['REASONING: delegate\nACTION: delegate\nAGENT: qwen\nTASK: kerjakan sesuatu', DONE], 'Suruh qwen kerjakan sesuatu');
      check('delegate: hasil CLI qwen palsu tampil', stdout.includes('delegated-ok-m90'));
    } finally {
      process.env.PATH = oldPath;
    }
  }

  // ── 16. web_search (fetch stub serper) ───────────────────────────────────
  {
    const realFetch = globalThis.fetch;
    process.env.SERPER_API_KEY = 'm90-fake-key';
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith('https://google.serper.dev/search')) {
        return new Response(JSON.stringify({
          organic: [{ title: 'Judul Uji M90', link: 'https://example.test/m90', snippet: 'Snippet uji M90' }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return realFetch(url, opts);
    };
    try {
      const { stdout } = await scenario(['REASONING: cari\nACTION: web_search\nQUERY: uji m90', DONE], 'Cari info uji m90 di web');
      check('web_search: hasil search tampil (judul/url)', stdout.includes('Judul Uji M90') || stdout.includes('example.test/m90'));
    } finally {
      globalThis.fetch = realFetch;
    }
  }

  // ── 17. web_fetch (fetch + dns stub) ────────────────────────────────────
  {
    const realFetch = globalThis.fetch;
    const realLookup = dns.promises.lookup;
    dns.promises.lookup = async (host, opts) => {
      if (host === 'example.test') return [{ address: '93.184.216.34', family: 4 }];
      return realLookup(host, opts);
    };
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith('https://example.test/')) {
        return new Response('<html><body><p>Isi halaman M90 yang di-fetch: data uji</p></body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } });
      }
      return realFetch(url, opts);
    };
    try {
      const { stdout } = await scenario(['REASONING: buka halaman\nACTION: web_fetch\nURL: https://example.test/m90', DONE], 'Buka https://example.test/m90 dan rangkum');
      check('web_fetch: isi halaman tampil di output', stdout.includes('Isi halaman M90'));
    } finally {
      globalThis.fetch = realFetch;
      dns.promises.lookup = realLookup;
    }
  }

  // ── 18. mcp_call (mock MCP server lokal) ────────────────────────────────
  {
    const mcp = await startMockMcpServer();
    try {
      fs.mkdirSync(path.join(TMP_HOME, '.kian_data'), { recursive: true });
      fs.writeFileSync(path.join(TMP_HOME, '.kian_data', 'connections.json'), JSON.stringify({
        connections: [{ name: 'mock-mcp', url: mcp.url, active: true, apiKey: null, tools: [] }],
      }));
      const { discoverTools } = await import('../mcp/client.js');
      const tools = await discoverTools();
      check('mcp_call: discovery dapat tool dari server', tools.some((t) => t.name === 'echo'));

      const { stdout } = await scenario([
        'REASONING: panggil echo\nACTION: mcp_call\nTOOL: echo\nPARAMS: {"pesan":"halo-mcp-m90"}',
      ], 'Panggil tool mcp echo dengan pesan halo-mcp-m90', tools);
      check('mcp_call: hasil tool echo tampil', stdout.includes('halo-mcp-m90'));
    } finally {
      await mcp.close();
    }
  }

  // ── 19. done ─────────────────────────────────────────────────────────────
  {
    // done butuh bukti (contract gate) → pakai write+read dulu.
    const { result } = await scenario([W('m90-done.txt', 'isi'), R('m90-done.txt'), DONE], 'Bikin file m90-done.txt');
    check('done: SUMMARY dikembalikan (setelah ada bukti)', typeof result === 'string' && result.includes('Selesai.'));
  }

} catch (err) {
  fail++;
  console.log(`  FAIL EXCEPTION: ${err?.stack?.split('\n').slice(0, 6).join('\n') || err}`);
} finally {
  if (realSettings !== null) fs.writeFileSync(SETTINGS, realSettings, 'utf8');
  else if (fs.existsSync(SETTINGS)) fs.unlinkSync(SETTINGS);
  try { fs.rmSync(TMP_HOME, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail, ${skipped} skip ===`);
process.exit(fail ? 1 : 0);
