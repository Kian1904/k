// tests/test-large-task-batch-m85.mjs — M85: rencana > MAX_PLAN_TASKS di-auto-batch.
import {
  splitPlanIntoBatches, executePlan, validatePlan,
  MAX_PLAN_TASKS, MAX_PLAN_TOTAL_TASKS,
} from '../src/orchestrator.ts';

let pass = 0, fail = 0;
const check = (label, cond) => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}`); }
};

const mkTask = (i, dep = null) => ({
  id: i, role: 'coder', brief: `Implementasi modul latihan nomor ${i} dengan rapi`, dependsOn: dep,
});

// ── 1. split: 6 task independen → 2 batch (4 + 2) ─────────────────────────
const six = Array.from({ length: 6 }, (_, i) => mkTask(i + 1));
const batches = splitPlanIntoBatches(six);
check('6 task → 2 batch', batches.length === 2);
check('tiap batch ≤ MAX_PLAN_TASKS', batches.every((b) => b.tasks.length <= MAX_PLAN_TASKS));
check('semua task masuk tepat sekali',
  batches.flatMap((b) => b.tasks.map((t) => t.id)).sort((a, b) => a - b).join(',') === '1,2,3,4,5,6');

// ── 2. dependency: dep selalu sebelum dependent di urutan flatten ──────────
const chain = [mkTask(1), mkTask(2, 1), mkTask(3, 2), mkTask(4, 3), mkTask(5, 4), mkTask(6, 5)];
const cb = splitPlanIntoBatches(chain);
const flatIds = cb.flatMap((b) => b.tasks.map((t) => t.id));
let orderOk = true;
for (const t of chain) {
  if (t.dependsOn != null && flatIds.indexOf(t.dependsOn) >= flatIds.indexOf(t.id)) orderOk = false;
}
check('chain: dep muncul sebelum dependent', orderOk);
check('chain: tiap batch ≤ MAX_PLAN_TASKS', cb.every((b) => b.tasks.length <= MAX_PLAN_TASKS));

// ── 3. executePlan 6 task: semua jalan, 2 batch_start ─────────────────────
let calls = 0;
const events = [];
const runTask = async () => {
  calls++;
  await new Promise((r) => setTimeout(r, 5));
  return 'hasil worker';
};
const r = await executePlan(
  { ok: true, tasks: six, problems: [], attempts: 1, raw: '' },
  {
    originalInstruction: 'x', agentMd: null, availableTools: [], threadId: null,
    stats: null, trackProvider: null, trackAction: null,
    isDangerous: () => false, askApproval: async () => ({ approved: true, condition: null }),
  },
  { runTask, onEvent: (e) => events.push(e) },
);
check('executePlan 6 task sukses', r.ok && r.results.length === 6);
check('semua worker jalan (calls===6)', calls === 6);
check('batch_start ter-emit 2x', events.filter((e) => e.type === 'batch_start').length === 2);
check('wave_start tetap ada', events.some((e) => e.type === 'wave_start'));

// ── 4. plan ≤ MAX_PLAN_TASKS: ga ada batch_start (perilaku lama) ───────────
const small = Array.from({ length: 3 }, (_, i) => mkTask(i + 1));
const ev2 = [];
const r2 = await executePlan(
  { ok: true, tasks: small, problems: [], attempts: 1, raw: '' },
  {
    originalInstruction: 'x', agentMd: null, availableTools: [], threadId: null,
    stats: null, trackProvider: null, trackAction: null,
    isDangerous: () => false, askApproval: async () => ({ approved: true, condition: null }),
  },
  { runTask: async () => 'ok', onEvent: (e) => ev2.push(e) },
);
check('rencana ≤4 task: tanpa batch_start (kompat)', r2.ok && !ev2.some((e) => e.type === 'batch_start'));

// ── 5. batas total ─────────────────────────────────────────────────────────
const huge = Array.from({ length: MAX_PLAN_TOTAL_TASKS + 1 }, (_, i) => mkTask(i + 1));
check('> MAX_PLAN_TOTAL_TASKS ditolak', validatePlan({ tasks: huge }).some((p) => p.includes('melebihi')));
const okN = Array.from({ length: MAX_PLAN_TOTAL_TASKS }, (_, i) => mkTask(i + 1));
check('MAX_PLAN_TOTAL_TASKS pas → valid', validatePlan({ tasks: okN }).length === 0);

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
