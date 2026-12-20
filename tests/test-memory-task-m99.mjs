// tests/test-memory-task-m99.mjs — M99: memory di casual, /task journal viewer,
// reflect buat task gagal.
//
// Kontrak:
//  - runCasual: loadTaskMemory(limit 2) masuk ke system prompt
//  - /task list|show: baca journal asli, tampilkan status/aksi/acceptance/note
//  - run-task: autoReflect dipanggil juga di jalur gagal (recovery stop + loop limit)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

let pass = 0;
let fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`); }
};

// ── 1. runCasual nyuntik memory relevan ────────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'run-casual.js'), 'utf8');
  check('casual: import loadTaskMemory', src.includes("import('./core/task-memory.ts')"));
  check('casual: loadTaskMemory dipanggil', src.includes('loadTaskMemory(instruction'));
  check('casual: limit 2 (ga bengkak)', /limit:\s*2/.test(src));
  check('casual: memoryText masuk CASUAL_SYSTEM', src.includes('${memoryText}'));
  check('casual: header "Memory relevan"', src.includes('Memory relevan'));
  check('casual: best-effort (try/catch)', /catch\s*\{\s*\/\*\s*best-effort/.test(src));
}

// ── 2. run-task: reflect juga saat gagal ──────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'run-task.ts'), 'utf8');
  const reflectCount = (src.match(/autoReflect\(\{/g) || []).length;
  check('task: autoReflect dipanggil >= 3 jalur (done + stop + loop limit)', reflectCount >= 3, `ketemu ${reflectCount}`);
  check('task: reflect jalur recovery stop', src.includes('Task gagal: ${decision.reason}'));
  check('task: reflect jalur loop limit', src.includes('loop limit ${maxLoops} tercapai'));
}

// ── 3. /task command: fungsional pakai journal asli ───────────────────────
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm99-task-'));
  const prevHome = process.env.HOME;
  process.env.HOME = tmp;
  const dir = path.join(tmp, '.kian_data', 'tasks');
  fs.mkdirSync(dir, { recursive: true });

  const entries = [
    { type: 'task_start', taskId: 't-ok', goal: 'bikin fitur login', status: 'running', at: '2026-12-20T10:00:00.000Z' },
    { type: 'action', action: 'write', target: 'src/login.ts', verified: true, at: '2026-12-20T10:00:10.000Z' },
    { type: 'action', action: 'bash', command: 'npm test', verified: false, error: 'exit 1', at: '2026-12-20T10:00:20.000Z' },
    { type: 'acceptance', id: 'login-ada', status: 'completed', evidence: 'src/login.ts dibuat', at: '2026-12-20T10:00:30.000Z' },
    { type: 'note', text: 'review: 1/2 aksi terverifikasi', at: '2026-12-20T10:00:40.000Z' },
    { type: 'status', status: 'completed', at: '2026-12-20T10:00:50.000Z' },
  ];
  fs.writeFileSync(path.join(dir, 't-ok.jsonl'), entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 't-run.jsonl'), JSON.stringify({ type: 'task_start', taskId: 't-run', goal: 'task masih jalan', status: 'running', at: '2026-12-20T11:00:00.000Z' }) + '\n');

  // Tangkap output: ui nulis ke stdout — intercept process.stdout.write
  const capture = async (fn) => {
    const chunks = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk) => { chunks.push(String(chunk)); return true; };
    try { await fn(); } finally { process.stdout.write = orig; }
    return chunks.join('');
  };

  const { handleTask } = await import('../src/commands/task.ts');

  // list: dua task, yang running ditandai aktif
  const listOut = await capture(() => handleTask(''));
  check('/task list: nyebut jumlah task', listOut.includes('2 task'), listOut.slice(0, 80));
  check('/task list: id task tampil', listOut.includes('t-ok') && listOut.includes('t-run'));
  check('/task list: status + hitungan aksi', listOut.includes('completed · 2 aksi'));
  check('/task list: verified/unverified dihitung', listOut.includes('1✓ 1✗'));
  check('/task list: task belum kelar ditandai aktif', listOut.includes('● aktif'));

  // show: detail lengkap
  const showOut = await capture(() => handleTask('show t-ok'));
  check('/task show: goal tampil', showOut.includes('bikin fitur login'));
  check('/task show: aksi verified ✓', showOut.includes('✓ write → src/login.ts'));
  check('/task show: aksi gagal ✗ + error', showOut.includes('✗ bash') && showOut.includes('exit 1'));
  check('/task show: acceptance criteria', showOut.includes('Acceptance criteria') && showOut.includes('login-ada'));
  check('/task show: catatan', showOut.includes('review: 1/2 aksi terverifikasi'));

  // show id ga ada
  const missOut = await capture(() => handleTask('show nope'));
  check('/task show: id ga ada → warning', missOut.includes('ga ada'));

  // subcommand ngawur
  const badOut = await capture(() => handleTask('bogus'));
  check('/task: subcommand ngawur → warning', badOut.includes('Subcommand ga dikenal'));

  process.env.HOME = prevHome;
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ── 4. wiring: /task kedaftar di repl + /help ─────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'repl.js'), 'utf8');
  check('repl: import handleTask', src.includes("import { handleTask } from './commands/task.ts'"));
  check('repl: dispatch /task', src.includes("startsWith('/task')") && src.includes('await handleTask(arg)'));
  check('repl: /help punya entri /task', src.includes("{ cmd: '/task'"));
}

// ── 5. task-journal: summary dari file journal asli ───────────────────────
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm99-journal-'));
  const fp = path.join(tmp, 't-sum.jsonl');
  fs.writeFileSync(fp, [
    JSON.stringify({ type: 'task_start', taskId: 't-sum', goal: 'g', status: 'running', at: '2026-12-20T09:00:00.000Z' }),
    JSON.stringify({ type: 'action', action: 'read', target: 'a.txt', verified: true, at: '2026-12-20T09:00:05.000Z' }),
    JSON.stringify({ type: 'status', status: 'failed', at: '2026-12-20T09:00:09.000Z' }),
  ].join('\n') + '\n');

  const { taskSummaryFromJournal, replayJournal, readJournal, listTaskFiles } = await import('../src/task-journal.ts');
  const s = taskSummaryFromJournal(fp);
  check('journal: summary taskId + goal', s?.taskId === 't-sum' && s?.goal === 'g');
  check('journal: summary status failed + terminal', s?.status === 'failed' && s?.terminal === true);
  check('journal: summary hitung aksi', s?.actions === 1 && s?.verifiedCount === 1);
  check('journal: listTaskFiles nemu file jsonl', listTaskFiles(tmp).length === 1);
  const st = replayJournal(readJournal(fp));
  check('journal: replay updatedAt ikut entry terakhir', st.updatedAt === '2026-12-20T09:00:09.000Z');
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
