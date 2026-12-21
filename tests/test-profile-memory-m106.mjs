// tests/test-profile-memory-m106.mjs — M106: profil user selalu di-inject ke
// prompt casual ("hai, siapa aku?" ga match TF-IDF tapi nama tetap kebaca).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(import.meta.dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m106-'));
process.env.HOME = TMP_HOME;
process.env.K_STREAM = '0';

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

const { saveDecision } = await import('../src/db.ts');
saveDecision({ key: 'nama', value: 'Kian', context: 'dari chat casual' });
saveDecision({ key: 'warna_favorit', value: 'biru' });

// ── 1. loadProfileMemory: cuma key profil ──────────────────────────────────
{
  const { loadProfileMemory } = await import('../src/core/task-memory.ts');
  const prof = await loadProfileMemory();
  check('profile: nama=Kian ikut', prof.some((p) => p.key === 'nama' && p.value === 'Kian'), JSON.stringify(prof));
  check('profile: key non-profil (warna_favorit) tidak ikut', !prof.some((p) => p.key === 'warna_favorit'), JSON.stringify(prof));
}

// ── 2. source ───────────────────────────────────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'run-casual.js'), 'utf8');
  check('casual: loadProfileMemory dipanggil', src.includes('loadProfileMemory()'));
  check('casual: blok "Profil user (ingat ini)"', src.includes('Profil user (ingat ini)'));
  check('casual: profileText masuk CASUAL_SYSTEM', src.includes('${profileText}'));
}

// ── 3. fungsional: prompt yang dikirim ke model memuat profil ──────────────
function makeServer(reply) {
  const seen = [];
  const s = http.createServer((req, res) => {
    let b = '';
    req.on('data', c => b += c);
    req.on('end', () => {
      seen.push(b);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: reply } }] }));
    });
  });
  return new Promise(r => s.listen(0, '127.0.0.1', () => r({ server: s, seen })));
}

const real = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
try {
  const { server, seen } = await makeServer('Kamu Kian!');
  fs.writeFileSync(SETTINGS, JSON.stringify([{ name: 'mock', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'x', model: 'm', active: true }]));

  const { runCasual } = await import('../src/run-casual.js');
  await runCasual('hai, siapa aku?', [], { tasks: 0 }, () => {}, () => {});
  server.close();

  const payload = seen.join('\n');
  check('fungsional: prompt memuat "Profil user"', payload.includes('Profil user (ingat ini)'));
  check('fungsional: prompt memuat nama Kian', /\[nama\]: Kian|nama.*Kian/.test(payload));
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
