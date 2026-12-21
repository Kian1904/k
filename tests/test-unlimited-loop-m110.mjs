// tests/test-unlimited-loop-m110.mjs — M110: batas loop dihapus.
//
// Agent kerja tanpa batas langkah; yang jaga cuma compact context
// (compactHistory + shrinkHistory) dan guard "loop buntu" (action identik
// berturut-turut). MAX_LOOPS env / agent.maxLoops tetap dihormati kalau diset.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const ROOT = path.resolve(import.meta.dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m110-loop-'));
process.env.HOME = TMP_HOME;

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

// ── 1. task-config: default tanpa batas ───────────────────────────────────
{
  const { createTaskRuntimeConfig } = await import('../src/core/task-config.ts');
  const def = createTaskRuntimeConfig({});
  check('default maxLoops = Infinity', def.maxLoops === Infinity, String(def.maxLoops));
  const envCap = createTaskRuntimeConfig({ env: { MAX_LOOPS: '3' } });
  check('MAX_LOOPS env dihormati', envCap.maxLoops === 3, String(envCap.maxLoops));
  const agentCap = createTaskRuntimeConfig({ agentConfig: { name: 'x', maxLoops: 7, actions: [], mcpTools: null } });
  check('agent.maxLoops dihormati', agentCap.maxLoops === 7, String(agentCap.maxLoops));
}

// ── 2. agents: maxLoops opsional ──────────────────────────────────────────
{
  const { AGENTS, validateAgent } = await import('../src/agents.js');
  check('agent researcher tanpa maxLoops', AGENTS.researcher.maxLoops === undefined);
  check('validateAgent: tanpa maxLoops valid', validateAgent(AGENTS.researcher).length === 0, JSON.stringify(validateAgent(AGENTS.researcher)));
  const bad = validateAgent({ name: 'x', persona: 'p', actions: ['read'], mcpTools: [], maxLoops: 0 });
  check('validateAgent: maxLoops 0 tetap ditolak', bad.length > 0);
}

// ── 3. shrinkHistory ──────────────────────────────────────────────────────
{
  const { shrinkHistory } = await import('../src/context-compaction.js');
  const big = 'x'.repeat(2000);
  const history = [];
  for (let i = 0; i < 40; i++) history.push({ action: 'read', target: `f${i}.js`, content: big, verified: true });
  const changed = shrinkHistory(history, { keepRecent: 30, maxFieldChars: 300 });
  check('shrinkHistory: field lama dipangkas', changed > 0, String(changed));
  check('shrinkHistory: entry lama dipendekkan', history[0].content.length < 400, String(history[0].content.length));
  check('shrinkHistory: entry TERBARU utuh', history[39].content.length === 2000, String(history[39].content.length));
  check('shrinkHistory: action + verified tetap', history[0].action === 'read' && history[0].verified === true);
  check('shrinkHistory: history pendek tidak disentuh', shrinkHistory([{ action: 'read', content: big }], { keepRecent: 30 }) === 0);
}

// ── 4. run-task: loop buntu dihentikan (bukan batas langkah) ──────────────
{
  const { runTask } = await import('../src/run-task.ts');
  const doneOnly = 'REASONING: sudah beres\nACTION: done\nSUMMARY: Semua sudah dikerjakan.';
  let calls = 0;
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', c => b += c);
    req.on('end', () => {
      calls++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: doneOnly } }] }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const real = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
  try {
    fs.writeFileSync(SETTINGS, JSON.stringify([{ name: 'mock', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'x', model: 'm', active: true }]));
    const noop = () => {};
    const out = await runTask('Bikin file penting.js', null, [], null, { tasks: 0, actions: 0 }, noop, noop, () => false, async () => ({ approved: true, condition: null }), null);
    check('loop buntu berhenti (tidak menggantung)', calls > 0 && calls <= 8, `calls=${calls}`);
    check('hasil BELUM selesai, bukan klaim sukses', typeof out === 'string' && /BELUM selesai/i.test(out), String(out && out.slice(0, 120)));
    check('alasan stuck loop disebut', /diulang|BELUM selesai/i.test(String(out)));
  } finally {
    server.close();
    if (real === null) { try { fs.unlinkSync(SETTINGS); } catch { /* ignore */ } }
    else fs.writeFileSync(SETTINGS, real);
  }
}

// ── 5. Source: loop tanpa batas + compact berkala ─────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'run-task.ts'), 'utf8');
  check('run-task: shrinkHistory dipanggil berkala', src.includes('shrinkHistory(history'));
  check('run-task: guard stuck loop ada', src.includes('STUCK_LIMIT'));
  check('run-task: step tanpa /Infinity', src.includes("Number.isFinite(maxLoops) ? `${i} / ${maxLoops}` : `${i}`"));
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
try { fs.rmSync(TMP_HOME, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(fail ? 1 : 0);
