// tests/test-intent-chatloop-m101.mjs — M101: "apa kabar?" → task → loop chat.
//
// Dua bug yang ditutup:
//  1. REALTIME_MARKERS cocok "kabar" di "apa kabar?" → heuristik bilang task.
//  2. Di task loop, ACTION: chat beruntun tanpa aksi teknis = loop sampai
//     maxLoops (25x) karena contract gate nolak done terus.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m101-'));
process.env.HOME = TMP_HOME;
process.env.K_STREAM = '0';

const { classifyIntentHeuristic } = await import('../src/intent.js');
const { runTask } = await import('../src/run-task.ts');

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

// ── 1. "apa kabar" = sapaan, bukan realtime ────────────────────────────────
{
  for (const t of ['apa kabar?', 'apa kabar', 'gimana kabar', 'bagaimana kabar?', 'apa kabar hari ini?']) {
    const r = classifyIntentHeuristic(t);
    check(`intent: "${t}" → casual`, r.intent === 'casual', JSON.stringify(r));
  }
}

// ── 2. realtime beneran tetap task ─────────────────────────────────────────
{
  const cases = [
    ['kabar terbaru hari ini', 'task'],
    ['berita hari ini', 'task'],
    ['harga bitcoin sekarang', 'task'],
    ['bikin file src/app.js', 'task'],
    ['halo', 'casual'],
    ['makasih', 'casual'],
  ];
  for (const [t, want] of cases) {
    const r = classifyIntentHeuristic(t);
    check(`intent: "${t}" → ${want}`, r.intent === want, JSON.stringify(r));
  }
}

// ── 3. guard: chat beruntun tanpa aksi teknis → stop, bukan loop 25x ───────
function makeServer(replies) {
  let i = 0;
  const s = http.createServer((req, res) => {
    let b = '';
    req.on('data', c => b += c);
    req.on('end', () => {
      const content = replies[Math.min(i, replies.length - 1)];
      i++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
    });
  });
  return new Promise(r => s.listen(0, '127.0.0.1', () => r({ server: s, count: () => i })));
}

const real = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
const noop = () => {};
const askApproval = async () => ({ approved: true, condition: null });

try {
  const chatReply = 'REASONING: sapaan\nACTION: chat\nREPLY: Apa kabar? Saya baik-baik saja, terima kasih! Ada yang bisa saya bantu?';
  const { server, count } = await makeServer([chatReply]);
  fs.writeFileSync(SETTINGS, JSON.stringify([{ name: 'mock', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'x', model: 'm', active: true }]));

  const out = await runTask(
    'apa kabar?',
    null, [], null, { tasks: 0, actions: 0 }, noop, noop,
    () => false, askApproval, null
  );
  server.close();

  check('guard: loop berhenti setelah 2 chat (bukan maxLoops)', count() === 2, `panggilan provider=${count()}`);
  check('guard: reply chat dikembalikan', typeof out === 'string' && /Apa kabar\?/.test(out), JSON.stringify(out && out.slice(0, 80)));
} catch (err) {
  fail++;
  console.log(`  FAIL EXCEPTION: ${err && err.stack ? err.stack.split('\n').slice(0, 4).join('\n') : err}`);
} finally {
  if (real !== null) fs.writeFileSync(SETTINGS, real, 'utf8');
  else if (fs.existsSync(SETTINGS)) fs.unlinkSync(SETTINGS);
  try { fs.rmSync(TMP_HOME, { recursive: true, force: true }); } catch {}
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
