// tests/test-tool-registry-m83.mjs — M83 (WS-4 T2): dynamic tool registry.
//
// Registry = satu sumber daftar action: ACTION_FORMAT di-build dari sini,
// KNOWN_ACTIONS dari sini, regex parser dari sini. Tool baru = registerTool.
import {
  listTools, toolNames, getTool, registerTool, unregisterTool,
  actionPattern, buildActionFormat, ACTION_FORMAT_HEADER,
} from '../src/core/tool-registry.ts';
import { ACTION_FORMAT, SYSTEM_PROMPT } from '../src/prompts/system.js';
import { KNOWN_ACTIONS, validateAgent } from '../src/agents.js';
import { planStep } from '../src/plan.ts';

let pass = 0, fail = 0;
const check = (label, cond) => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}`); }
};

// ── 1. Registry isi lengkap ────────────────────────────────────────────────
check('registry punya 25 tool (24 action + done)', listTools().length === 25);
check('semua KNOWN_ACTIONS ada di registry', KNOWN_ACTIONS.every(n => toolNames().includes(n)));
check('KNOWN_ACTIONS.length === 24 (done ga dihitung)', KNOWN_ACTIONS.length === 24);
check('getTool("python") ada', !!getTool('python') && getTool('python').group === 'exec');
check('getTool nama ngawur -> undefined', getTool('ngawur') === undefined);
check('semua tool punya group + summary', listTools().every(t => t.group && t.summary));

// ── 2. Prompt di-build dari registry ───────────────────────────────────────
check('ACTION_FORMAT === buildActionFormat()', ACTION_FORMAT === buildActionFormat());
check('ACTION_FORMAT mulai dari header', ACTION_FORMAT.startsWith(ACTION_FORMAT_HEADER));
check('SYSTEM_PROMPT masih memuat ACTION_FORMAT', SYSTEM_PROMPT.includes(ACTION_FORMAT));
check('tiap tool ber-format punya ACTION: <nama>',
  listTools().filter(t => t.format).every(t => t.format.includes(`ACTION: ${t.name}`)));
check('tiap nama action ada di ACTION_FORMAT (termasuk move)',
  toolNames().every(n => ACTION_FORMAT.includes(`ACTION: ${n}`)));

// ── 3. Regex parser dari registry ──────────────────────────────────────────
const re = new RegExp(`ACTION:\\s*(${actionPattern()})`);
check('regex cocok semua nama action', toolNames().every(n => re.test(`ACTION: ${n}`)));
check('regex cocok "ACTION: done"', re.test('REASONING: x\nACTION: done'));
check('regex ga cocok action ngawur', !re.test('ACTION: terbang'));

// ── 4. planStep masih parse (mock askFn) ──────────────────────────────────
const ask = async () => 'REASONING: halo\nACTION: chat\nREPLY: hai';
const step = await planStep(ask, {
  instruction: 'tes', fileSnapshot: '', history: [], agentMd: null,
  recentMemory: null, availableTools: [], webSearchCount: 0,
});
check('planStep parse chat dari registry regex', step.action === 'chat' && step.reply === 'hai');

// ── 5. registerTool → otomatis masuk prompt + validasi ────────────────────
const before = buildActionFormat();
const def = {
  name: 'coba_tool',
  summary: 'Tool percobaan M83',
  group: 'meta',
  format: 'Format coba:\nREASONING: <alasan>\nACTION: coba_tool\nTARGET: <path>',
};
registerTool(def);
check('registerTool → toolNames ikut', toolNames().includes('coba_tool'));
check('registerTool → buildActionFormat ikut', buildActionFormat().includes('ACTION: coba_tool'));
check('registerTool → actionPattern ikut cocok', new RegExp(`ACTION:\\s*(${actionPattern()})`).test('ACTION: coba_tool'));
check('registerTool → validateAgent terima action baru',
  validateAgent({ name: 'x', persona: 'p', actions: ['coba_tool'], mcpTools: [], maxLoops: 1 }).length === 0);

// nama invalid ditolak
let threw = false;
try { registerTool({ name: 'Bad Name!', summary: '', format: '', group: 'meta' }); } catch { threw = true; }
check('registerTool nama invalid → throw', threw);

unregisterTool('coba_tool');
check('unregisterTool → buildActionFormat balik persis', buildActionFormat() === before);
check('unregisterTool → nama ilang', !toolNames().includes('coba_tool'));

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
