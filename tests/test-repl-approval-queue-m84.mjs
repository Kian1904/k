// tests/test-repl-approval-queue-m84.mjs — M84 (WS-4 paralel wave, sisa):
// approval REPL diserialkan lewat createApprovalQueue (Telegram udah sejak M28).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApprovalController } from '../src/core/repl-session.ts';
import { createApprovalQueue } from '../src/approval-queue.js';

let pass = 0, fail = 0;
const check = (label, cond) => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}`); }
};

function makeController(ask) {
  return createApprovalController({
    ask,
    print: () => {},
    approvalMode: () => 'safe',
    sessionAllowed: new Set(),
    prompt: '> ',
  });
}

// ── 1. Tanpa queue: ask() overlap (bug lama) ───────────────────────────────
let active = 0, maxActive = 0;
const rawAsk = async () => {
  active++; maxActive = Math.max(maxActive, active);
  await new Promise((r) => setTimeout(r, 15));
  active--;
  return '1';
};
const raw = makeController(rawAsk);
await Promise.all(['bash', 'edit', 'write'].map((l) => raw(l)));
check('tanpa queue: ask() overlap (bug lama)', maxActive > 1);

// ── 2. Dengan queue: serial FIFO ──────────────────────────────────────────
active = 0; maxActive = 0;
const trace = [];
const seqAsk = async () => {
  active++; maxActive = Math.max(maxActive, active);
  trace.push('start');
  await new Promise((r) => setTimeout(r, 15));
  trace.push('end');
  active--;
  return '1';
};
const queued = createApprovalQueue(makeController(seqAsk));
const out = await Promise.all(['bash', 'edit', 'write'].map((l) => queued(l)));
check('dengan queue: semua approved', out.length === 3 && out.every((o) => o.approved));
check('dengan queue: ask tidak overlap (maxActive===1)', maxActive === 1);
check('dengan queue: FIFO', trace.join(',') === 'start,end,start,end,start,end');

// ── 3. Jawaban "3" (tolak) tetap diterusin ─────────────────────────────────
const denyAsk = async () => '3';
const denyQueued = createApprovalQueue(makeController(denyAsk));
const deny = await Promise.all([denyQueued('bash'), denyQueued('edit')]);
check('queue: jawaban tolak diterusin', deny.every((v) => v.approved === false));

// ── 4. Wiring di repl.js ──────────────────────────────────────────────────
const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, '../src/repl.js'), 'utf8');
check('repl.js import createApprovalQueue', src.includes("from './approval-queue.js'"));
check('repl.js bungkus approvalController pakai queue',
  /const askApproval = createApprovalQueue\(approvalController\);/.test(src));

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
