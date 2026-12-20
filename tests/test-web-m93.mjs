// tests/test-web-m93.mjs — M93: `kian web` (HTTP server + SSE + browser UI).
//
// Kontrak:
//  - GET / → HTML self-contained (no CDN)
//  - GET /api/state → JSON state sesi
//  - POST /api/chat → SSE stream (log/approval/ask_user/state/busy/turn_end/end)
//  - POST /api/approve → resolve approval mid-stream
//  - POST /api/answer → resolve ask_user mid-stream
//  - POST /api/mode → ganti mode approval
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m93-'));
process.env.HOME = TMP;
process.env.K_STREAM = '0';
delete process.env.KIAN_WORKSPACE;

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

const { startWebServer } = await import('../src/web/server.ts');
const { discoverWorkspaceRoot } = await import('../src/core/workspace.ts');
const { setEventSink } = await import('../src/ui.js');

process.chdir(TMP);
discoverWorkspaceRoot(TMP, { preferStart: true });

const realSettings = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
const DONE = 'REASONING: beres\nACTION: done\nSUMMARY: Selesai.';

async function withMock(replies, fn) {
  let i = 0;
  const seen = [];
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c));
    req.on('end', () => {
      seen.push(b);
      const content = replies[Math.min(i, replies.length - 1)]; i++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  fs.writeFileSync(SETTINGS, JSON.stringify([{ name: 'mock', baseUrl: `http://127.0.0.1:${srv.address().port}/v1`, apiKey: 'x', model: 'm', active: true }]));
  try { return await fn(); } finally { srv.close(); }
}

async function streamChat(base, message, onEvent) {
  const res = await fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message }) });
  if (!res.ok) return { status: res.status, events: [] };
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const events = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx); buf = buf.slice(idx + 2);
      let ev = 'message', data = '';
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) ev = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      let d; try { d = JSON.parse(data); } catch { continue; }
      events.push({ ev, d });
      if (onEvent) await onEvent(ev, d);
    }
  }
  return { status: res.status, events };
}

let handle = null;
try {
  handle = await startWebServer({ port: 0 });
  const base = handle.url;
  check('server start di 127.0.0.1 ephemeral port', handle.port > 0 && base.startsWith('http://127.0.0.1:'));

  // ── 1. static + state ─────────────────────────────────────────────────────
  {
    const r = await fetch(base + '/');
    const html = await r.text();
    check('GET / → 200 html', r.status === 200 && (r.headers.get('content-type') || '').includes('text/html'));
    check('UI self-contained (no CDN eksternal)', html.includes('<!doctype html') && !/https?:\/\/(cdn|unpkg|cdnjs)/i.test(html));
    check('UI punya api/chat + api/approve + api/answer', html.includes('/api/chat') && html.includes('/api/approve') && html.includes('/api/answer'));

    const st = await (await fetch(base + '/api/state')).json();
    check('GET /api/state → ada model/mode/cwd/tools/agent', typeof st.model === 'string' && st.mode === 'safe' && typeof st.cwd === 'string' && typeof st.tools === 'number' && typeof st.agent === 'string', JSON.stringify(st));
    check('state cwd = workspace (TMP)', st.cwd === fs.realpathSync(TMP) || st.cwd === TMP);
  }

  // ── 2. casual via SSE ────────────────────────────────────────────────────
  {
    const { status, events } = await withMock(['Halo juga, nerd.'], () => streamChat(base, 'halo'));
    const asst = events.find((e) => e.ev === 'assistant');
    check('chat casual: HTTP 200 + SSE assistant', status === 200 && !!asst && asst.d.text.includes('Halo juga, nerd.'));
    check('chat casual: stream ditutup event end', events[events.length - 1]?.ev === 'end');
  }

  // ── 3. task write + approval mid-stream ──────────────────────────────────
  {
    const target = path.join(TMP, 'm93-web.txt');
    const replies = [
      'REASONING: tulis\nACTION: write\nTARGET: m93-web.txt\n===CONTENT_START===\nhalo dari web\n===CONTENT_END===',
      'REASONING: baca\nACTION: read\nTARGET: m93-web.txt',
      DONE,
    ];
    let approvalSeen = null;
    const { events } = await withMock(replies, () => streamChat(base, 'Buat file m93-web.txt isinya halo dari web', async (ev, d) => {
      if (ev === 'approval' && !approvalSeen) {
        approvalSeen = d;
        await fetch(base + '/api/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: d.id, decision: 'once' }) });
      }
    }));
    check('task: approval event muncul (action write)', approvalSeen?.action === 'write' && approvalSeen?.destructive === false);
    check('task: file kebuat setelah approve', fs.existsSync(target) && fs.readFileSync(target, 'utf8').includes('halo dari web'));
    check('task: stream punya log action/block', events.some((e) => e.ev === 'log' && (e.d.kind === 'action' || e.d.kind === 'block')));
    const turn = events.find((e) => e.ev === 'turn_end');
    check('task: turn_end bawa hasil', !!turn && String(turn.d.result).includes('Selesai'));
  }

  // ── 4. ask_user mid-stream ───────────────────────────────────────────────
  {
    fs.writeFileSync(path.join(TMP, 'm93-note.txt'), 'catatan buat dibaca\n');
    const replies = [
      'REASONING: baca\nACTION: read\nTARGET: m93-note.txt',
      'REASONING: tanya\nACTION: ask_user\nQUESTION: Warna apa?\nOPTIONS: biru | merah',
      DONE,
    ];
    let askSeen = null;
    let seenBodies = [];
    await withMock(replies, async () => {
      const origPush = null;
      const r = await streamChat(base, 'Baca file m93-note.txt lalu tanya warna favorit user', async (ev, d) => {
        if (ev === 'ask_user' && !askSeen) {
          askSeen = d;
          await fetch(base + '/api/answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: d.id, answer: 'biru' }) });
        }
      });
      return r;
    });
    check('ask_user: event + options kebawa', askSeen?.question === 'Warna apa?' && Array.isArray(askSeen?.options) && askSeen.options.join(',') === 'biru,merah');
    check('ask_user: stream selesai tanpa hang', true);
  }

  // ── 5. /clear, /mode, 404 ────────────────────────────────────────────────
  {
    const before = (await (await fetch(base + '/api/state')).json()).threadId;
    const { events } = await streamChat(base, '/clear');
    const asst = events.find((e) => e.ev === 'assistant');
    const after = (await (await fetch(base + '/api/state')).json()).threadId;
    check('/clear: thread baru dibuat', asst && asst.d.text.includes('Thread baru') && after !== before);

    const mr = await fetch(base + '/api/mode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'yolo' }) });
    const mj = await mr.json();
    check('/api/mode: ganti ke yolo', mr.status === 200 && mj.mode === 'yolo' && (await (await fetch(base + '/api/state')).json()).mode === 'yolo');
    await fetch(base + '/api/mode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'safe' }) });

    const nf = await fetch(base + '/api/nope');
    check('route ngawur → 404', nf.status === 404);
  }

  // ── 6. event sink ui.js (hook mentah) ────────────────────────────────────
  {
    const seen = [];
    setEventSink((kind, text) => seen.push([kind, text]));
    const { print, printBlock, actionIndicator } = await import('../src/ui.js');
    print('reasoning', 'mikir m93');
    printBlock('blok m93');
    actionIndicator('read', 'm93.txt');
    setEventSink(null);
    check('event sink: print/printBlock/actionIndicator ke-hook',
      seen.some(([k, t]) => k === 'reasoning' && t === 'mikir m93') &&
      seen.some(([k, t]) => k === 'block' && t === 'blok m93') &&
      seen.some(([k, t]) => k === 'action' && t.includes('read m93.txt')),
      JSON.stringify(seen));
  }
} catch (err) {
  fail++;
  console.log(`  FAIL EXCEPTION: ${err?.stack?.split('\n').slice(0, 8).join('\n') || err}`);
} finally {
  if (handle) await handle.close().catch(() => {});
  if (realSettings !== null) fs.writeFileSync(SETTINGS, realSettings, 'utf8');
  else if (fs.existsSync(SETTINGS)) fs.unlinkSync(SETTINGS);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
