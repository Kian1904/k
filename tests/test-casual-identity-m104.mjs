// tests/test-casual-identity-m104.mjs — M104: casual punya identitas KIAN,
// waktu sekarang, daftar command; chat repeat tidak di-print dua kali.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(import.meta.dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m104-'));
process.env.HOME = TMP_HOME;
process.env.K_STREAM = '0';

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

// ── 1. source: prompt casual ───────────────────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'run-casual.js'), 'utf8');
  check('casual: identitas KIAN', src.includes('Kamu KIAN — agent CLI buatan Kian'));
  check('casual: larangan sebut nama model', src.includes('jangan sebut nama model'));
  check('casual: waktu sekarang diinjeksi', src.includes('Waktu sekarang: ${timeText}'));
  check('casual: daftar command CLI', src.includes('Command CLI yang tersedia:') && src.includes('/help') && src.includes('/memory') && src.includes('/task'));
}

// ── 2. chat repeat tidak di-print dua kali ────────────────────────────────
const { runTask } = await import('../src/run-task.ts');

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
  const reply = 'REASONING: sapaan\nACTION: chat\nREPLY: Halo dari M104!';
  const { server } = await makeServer([reply]);
  fs.writeFileSync(SETTINGS, JSON.stringify([{ name: 'mock', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'x', model: 'm', active: true }]));

  const chunks = [];
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (c) => { chunks.push(String(c)); return true; };
  let out;
  try {
    out = await runTask('kamu bisa tampilkan command?', null, [], null, { tasks: 0, actions: 0 }, noop, noop, () => false, askApproval, null);
  } finally {
    process.stdout.write = origWrite;
    server.close();
  }
  const text = chunks.join('');
  const occurrences = (text.match(/Halo dari M104!/g) || []).length;
  check('repeat: reply cuma di-print 1x (bukan 2x)', occurrences === 1, `ketemu ${occurrences}x`);
  check('repeat: return reply tetap ada', typeof out === 'string' && /Halo dari M104!/.test(out));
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
