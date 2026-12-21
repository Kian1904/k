// tests/test-casual-memory-m105.mjs — M105: reply dobel (streaming + printAssistantReply)
// dan fakta personal dari chat casual ("panggil aku Kian") disimpan ke memory.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(import.meta.dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m105-'));
process.env.HOME = TMP_HOME;
process.env.K_STREAM = '0';

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

// ── 1. extractPersonalFacts ────────────────────────────────────────────────
{
  const { extractPersonalFacts } = await import('../src/run-casual.js');
  const f1 = extractPersonalFacts('kamu bisa panggil aku kian');
  check('fakta: "panggil aku kian" → nama=Kian', f1.length === 1 && f1[0].key === 'nama' && f1[0].value === 'Kian', JSON.stringify(f1));
  const f2 = extractPersonalFacts('nama aku kian');
  check('fakta: "nama aku kian" → nama=Kian', f2.length === 1 && f2[0].value === 'Kian', JSON.stringify(f2));
  const f3 = extractPersonalFacts('namaku budi');
  check('fakta: "namaku budi" → nama=Budi', f3.length === 1 && f3[0].value === 'Budi', JSON.stringify(f3));
  const f4 = extractPersonalFacts('siapa nama aku?');
  check('fakta: pertanyaan "siapa nama aku?" bukan fakta', f4.length === 0, JSON.stringify(f4));
}

// ── 2. source: repl — user dulu, reply sekali ─────────────────────────────
{
  const replSrc = fs.readFileSync(path.join(ROOT, 'src', 'repl.js'), 'utf8');
  const casualBlock = replSrc.slice(replSrc.indexOf("if (intent === 'casual')"), replSrc.indexOf("else if (intent === 'hybrid')"));
  check('repl: print user SEBELUM runCasual', casualBlock.indexOf("print('user', instruction)") > 0 && casualBlock.indexOf("print('user', instruction)") < casualBlock.indexOf('runCasual('));
  check('repl: tidak ada panggilan printAssistantReply di blok casual', !/printAssistantReply\s*\(/.test(casualBlock));
  check('repl: endStream tetap ada', casualBlock.includes('shell.api.endStream()'));
}

// ── 3. source: runCasual nyimpen fakta ────────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'run-casual.js'), 'utf8');
  check('casual: extractPersonalFacts dipanggil', src.includes('extractPersonalFacts(instruction)'));
  check('casual: executeRemember dipanggil', src.includes('executeRemember(f.key, f.value'));
}

// ── 4. fungsional: runCasual → decision tersimpan ─────────────────────────
function makeServer(reply) {
  const s = http.createServer((req, res) => {
    let b = '';
    req.on('data', c => b += c);
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: reply } }] }));
    });
  });
  return new Promise(r => s.listen(0, '127.0.0.1', () => r({ server: s })));
}

const real = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;

try {
  const { server } = await makeServer('Oke, Kian!');
  fs.writeFileSync(SETTINGS, JSON.stringify([{ name: 'mock', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'x', model: 'm', active: true }]));

  const { runCasual } = await import('../src/run-casual.js');
  await runCasual('kamu bisa panggil aku kian', [], { tasks: 0 }, () => {}, () => {});
  server.close();

  const db = await import('../src/db.ts');
  const all = db.getAllDecisions();
  const hit = all.find((d) => d.key === 'nama' && String(d.value).toLowerCase() === 'kian');
  check('fungsional: decision nama=Kian tersimpan', Boolean(hit), JSON.stringify(all.slice(0, 3)));

  // retrieval: "siapa nama aku?" harus nemu
  const { loadTaskMemory } = await import('../src/core/task-memory.ts');
  const items = await loadTaskMemory('siapa nama aku?', { limit: 3, noteLimit: 1 });
  check('fungsional: loadTaskMemory("siapa nama aku?") dapet nama=Kian', items.some((i) => i.key === 'nama' && /kian/i.test(i.value)), JSON.stringify(items));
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
