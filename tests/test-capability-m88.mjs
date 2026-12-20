// tests/test-capability-m88.mjs — M88: capability suite (E2E).
//
// M58 benchmark menguji agent lewat runTask + mock provider. Suite ini nambah
// kapabilitas yang lahir setelahnya (M71–M87) dan mengujinya END-TO-END lewat
// runTask asli / DB asli:
//
//   1. python action E2E   (M71/M82) — agent nulis kode, hasilnya kepakai
//   2. node action E2E     (M71)     — selalu jalan (node ada di semua CI)
//   3. memory masuk prompt (M82)     — decision + learning + note graph kebaca
//   4. MCP-first prompt    (M86)     — daftar tool MCP + aturan MCP-FIRST
//   5. mcp_call tool asing (M86)     — hint nama tool yang tersedia
//   6. self-correct retry  (M56)     — balasan ngawur → dicoba ulang → selesai
//   7. getRecentConversation (M81)   — yang diambil pesan TERBARU
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m88-'));
process.env.HOME = TMP_HOME;
process.env.K_STREAM = '0';

const { runTask } = await import('../src/run-task.ts');

let pass = 0, fail = 0, skipped = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));
const skip = (l) => { skipped++; console.log(`  SKIP ${l}`); };

function hasPython() {
  const sep = process.platform === 'win32' ? ';' : ':';
  const pathDirs = (process.env.PATH || '').split(sep).filter(Boolean);
  const names = process.platform === 'win32' ? ['python.exe', 'python3.exe', 'python'] : ['python3', 'python'];
  for (const dir of pathDirs) {
    for (const n of names) {
      const full = path.join(dir, n);
      try { fs.accessSync(full, fs.constants.X_OK); } catch { continue; }
      try { execFileSync(full, ['--version'], { stdio: 'ignore', timeout: 5000 }); return true; } catch { /* stub */ }
    }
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
const stats = () => ({ tasks: 0, actions: 0 });

async function run(instruction, tools = []) {
  const origCwd = process.cwd();
  process.chdir(TMP_HOME);
  try {
    return await captureStdout(() => runTask(instruction, null, tools, null, stats(), noop, noop, () => false, askApproval, null));
  } finally {
    process.chdir(origCwd);
  }
}

try {
  // ── 1. python action E2E ─────────────────────────────────────────────────
  if (!pythonAvailable) {
    skip('python action E2E (python tidak ada di environment ini)');
  } else {
    const s = await makeServer([
      'REASONING: hitung pakai python\nACTION: python\nCODE: |\n  print(6 * 7)',
      'REASONING: beres\nACTION: done\nSUMMARY: Hasil 42.',
    ]);
    useMock(s.url);
    const { result, stdout } = await run('Hitung 6*7 pakai python');
    s.srv.close();
    check('python: kode dieksekusi (stdout berisi 42)', stdout.includes('42'));
    check('python: task selesai', typeof result === 'string' && result.length > 0);
  }

  // ── 2. node action E2E ───────────────────────────────────────────────────
  {
    const s = await makeServer([
      'REASONING: hitung pakai node\nACTION: node\nCODE: |\n  console.log(21 * 2)',
      'REASONING: beres\nACTION: done\nSUMMARY: Hasil 42.',
    ]);
    useMock(s.url);
    const { result, stdout } = await run('Hitung 21*2 pakai node');
    s.srv.close();
    check('node: kode dieksekusi (stdout berisi 42)', stdout.includes('42'));
    check('node: task selesai', typeof result === 'string' && result.length > 0);
  }

  // ── 3. memory masuk prompt (M82) ─────────────────────────────────────────
  {
    const { saveDecision, saveLearningSummary } = await import('../src/db.ts');
    saveDecision({ key: 'bahasa', value: 'Jawa' });
    saveLearningSummary({ summary: 'Gunakan python buat hitung aritmatika.', sourceIds: [] });

    const s = await makeServer(['REASONING: oke\nACTION: done\nSUMMARY: Sip.']);
    useMock(s.url);
    await run('Pakai python untuk hitung aritmatika — ingat bahasa gw');
    s.srv.close();
    const all = s.requests.join('\n');
    check('memory: decision masuk ke prompt', all.includes('[bahasa]: Jawa'));
    check('memory: learning masuk ke prompt', all.includes('Gunakan python buat hitung aritmatika'));
  }

  // ── 4. MCP-first prompt (M86) ────────────────────────────────────────────
  {
    const fakeTool = {
      name: 'instabox_exec', description: 'Jalankan perintah di mesin Instabox',
      inputSchema: { properties: { cmd: { description: 'shell command', type: 'string' } }, required: ['cmd'] },
      _serverName: 'instabox', _serverUrl: 'https://api.instabox.sh/mcp',
    };
    const s = await makeServer(['REASONING: oke\nACTION: done\nSUMMARY: Sip.']);
    useMock(s.url);
    await run('Cek isi mesin instabox', [fakeTool]);
    s.srv.close();
    const all = s.requests.join('\n');
    check('mcp: daftar MCP tools masuk prompt', all.includes('MCP Tools yang tersedia') && all.includes('instabox_exec'));
    check('mcp: aturan MCP-FIRST masuk prompt', all.includes('ATURAN MCP-FIRST') && all.includes('mcp_call'));
    check('mcp: param tool ikut (wajib)', all.includes('cmd (wajib): shell command'));
  }

  // ── 5. mcp_call tool asing → hint nama tool tersedia (M86) ─────────────
  {
    const fakeTool = { name: 'instabox_exec', description: 'x', inputSchema: { properties: {} } };
    const s = await makeServer([
      'REASONING: panggil\nACTION: mcp_call\nTOOL: ngawur_tool\nPARAMS: {}',
      'REASONING: beres\nACTION: done\nSUMMARY: Selesai.',
    ]);
    useMock(s.url);
    const { stdout } = await run('Pakai MCP ngawur_tool', [fakeTool]);
    s.srv.close();
    check('mcp asing: error nyebut tool tidak ditemukan', /tidak ditemukan di pool/i.test(stdout));
    check('mcp asing: hint nama tool yang tersedia', stdout.includes('instabox_exec'));
  }

  // ── 6. self-correct retry (M56) ──────────────────────────────────────────
  {
    const s = await makeServer([
      'Halo, ini jawaban tanpa format ACTION sama sekali.',
      'REASONING: maaf, saya ulang\nACTION: write\nTARGET: retry88.txt\n===CONTENT_START===\nisi retry\n===CONTENT_END===',
      'REASONING: verifikasi\nACTION: read\nTARGET: retry88.txt',
      'REASONING: beres\nACTION: done\nSUMMARY: Sudah benar.',
    ]);
    useMock(s.url);
    const { result } = await run('Bikin file retry88.txt berisi isi retry');
    s.srv.close();
    check('retry: balasan ngawur → dicoba ulang (>=2 request)', s.requests.length >= 2);
    check('retry: file tetap dibuat setelah retry', fs.existsSync(path.join(TMP_HOME, 'retry88.txt')));
    check('retry: task selesai', typeof result === 'string' && result.includes('Sudah benar'));
  }

  // ── 7. getRecentConversation — pesan TERBARU (M81) ─────────────────────
  {
    const { createThread, logStep, getConversation, getRecentConversation } = await import('../src/db.ts');
    const tid = createThread('m88-recent');
    for (const word of ['satu', 'dua', 'tiga', 'empat']) {
      logStep({ threadId: tid, role: 'user', content: `pesan ${word}` });
    }
    const first = getConversation(tid, 2).map((r) => r.content);
    const recent = getRecentConversation(tid, 2).map((r) => r.content);
    check('getRecentConversation: ambil 2 pesan TERAKHIR', recent.join('|') === 'pesan tiga|pesan empat');
    check('getConversation (lama): tetap 2 pesan PERTAMA', first.join('|') === 'pesan satu|pesan dua');
  }

} catch (err) {
  fail++;
  console.log(`  FAIL EXCEPTION: ${err?.stack?.split('\n').slice(0, 5).join('\n') || err}`);
} finally {
  if (realSettings !== null) fs.writeFileSync(SETTINGS, realSettings, 'utf8');
  else if (fs.existsSync(SETTINGS)) fs.unlinkSync(SETTINGS);
  try { fs.rmSync(TMP_HOME, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail, ${skipped} skip ===`);
process.exit(fail ? 1 : 0);
