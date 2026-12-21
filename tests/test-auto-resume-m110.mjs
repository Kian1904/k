// tests/test-auto-resume-m110.mjs — M110: auto-resume + stream recovery.
//
// Yang dites:
//   - journal non-terminal terdeteksi sebagai pending
//   - journal terminal (completed/failed/cancelled) tidak
//   - buildResumeInstruction menghasilkan instruksi yang menyebut yg sudah selesai
//   - repl.js punya blok auto-resume (source check)
//   - run-casual.js punya stream recovery (source check)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m110-'));
process.env.HOME = TMP;

const { TASK_STATUS, createJournal, appendEntry, listTaskFiles, taskSummaryFromJournal } = await import('../src/task-journal.ts');
const { planResume, buildResumeInstruction, isResumable } = await import('../src/experimental/task-resume.js');

// ── 1. Journal non-terminal terdeteksi ─────────────────────────────────────
{
  const dir = path.join(TMP, '.kian_data', 'tasks');
  const j = createJournal({ dir, taskId: 't-pending', goal: 'bikin fitur X', status: TASK_STATUS.RUNNING });
  appendEntry(j, { type: 'action', action: 'read', target: 'src/a.ts', verified: true });
  appendEntry(j, { type: 'action', action: 'bash', command: 'npm test', verified: false, error: 'exit 1' });

  const files = listTaskFiles(dir);
  check('journal kebaca', files.length === 1, `${files.length}`);
  const summary = taskSummaryFromJournal(files[0]);
  check('summary non-terminal', summary && summary.terminal === false);
  check('goal kebaca', summary?.goal === 'bikin fitur X', String(summary?.goal));

  const plan = planResume(files[0]);
  check('planResume canResume', plan.canResume === true);
  check('completedActions = 1', plan.completedActions.length === 1, String(plan.completedActions.length));
  check('failedActions = 1', plan.failedActions.length === 1, String(plan.failedActions.length));
  check('isResumable true', isResumable(files[0]) === true);

  const instr = buildResumeInstruction(plan);
  check('instruksi nyebut goal', instr.includes('bikin fitur X'));
  check('instruksi nyebut yg sudah selesai', instr.includes('src/a.ts'));
  check('instruksi larang ngulang', /jangan mengulang/i.test(instr));
}

// ── 2. Journal terminal tidak terdeteksi ───────────────────────────────────
{
  const dir = path.join(TMP, '.kian_data', 'tasks2');
  const j = createJournal({ dir, taskId: 't-done', goal: 'task selesai', status: TASK_STATUS.RUNNING });
  appendEntry(j, { type: 'status', status: TASK_STATUS.COMPLETED, summary: 'beres' });

  const files = listTaskFiles(dir);
  const summary = taskSummaryFromJournal(files[0]);
  check('summary terminal', summary?.terminal === true);
  check('isResumable false utk completed', isResumable(files[0]) === false);
  const plan = planResume(files[0]);
  check('planResume canResume false', plan.canResume === false);
  check('alasan terminal disebut', /terminal/i.test(plan.reason));
}

// ── 3. Source checks: repl.js auto-resume ─────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'repl.js'), 'utf8');
  check('repl: ada auto-resume block', src.includes('auto-resume'));
  check('repl: panggil listTaskFiles', src.includes('listTaskFiles'));
  check('repl: panggil planResume', src.includes('planResume'));
  check('repl: panggil buildResumeInstruction', src.includes('buildResumeInstruction'));
  check('repl: gate TTY interaktif', src.includes('process.stdout.isTTY'));
  check('repl: env AUTO_RESUME bisa matiin', src.includes("AUTO_RESUME"));
  check('repl: filter task terminal', src.includes('if (!s || s.terminal) return false'));
  check('repl: filter source repl', src.includes("head?.meta?.source !== 'repl'"));
  check('repl: handler /resume', src.includes("startsWith('/resume')"));
  check('repl: handler /retry', src.includes("startsWith('/retry')"));
  check('repl: handler /stop', src.includes("=== '/stop'"));
  check('repl: handler /replan', src.includes("startsWith('/replan')"));
  check('repl: tandai task REPL', src.includes("process.env.KIAN_TASK_SOURCE = 'repl'"));
  check('repl: filter freshness 6 jam', src.includes('FRESH_MS'));
  check('repl: wajib ada aksi', src.includes('s.actions < 1'));
  check('repl: tanya user sebelum resume', src.includes('Lanjutkan task ini?'));
  check('repl: log [RESUME]', src.includes('[RESUME]'));
}

// ── 4. Source checks: run-casual.js stream recovery ───────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'run-casual.js'), 'utf8');
  check('casual: streamError variable', src.includes('streamError'));
  check('casual: catch partial', src.includes('if (!raw || !raw.trim()) throw err'));
  check('casual: tandai stream terputus', src.includes('Stream terputus di tengah'));
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(fail ? 1 : 0);
