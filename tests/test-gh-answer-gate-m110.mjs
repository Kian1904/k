// tests/test-gh-answer-gate-m110.mjs — M110: task tanya-jawab via gh gak loop lagi.
//
// Dulu: "apa repo paling aktif ku di github?" → gh sukses → ACTION: done →
// DITOLAK completion gate + review (baseline evidence cuma terima edit/bash/
// web/read) → model ngulang gh terus sampai batas langkah.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

let ghOk = false;
try {
  ghOk = execFileSync('gh', ['--version'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).includes('gh');
} catch { ghOk = false; }
let ghLoggedIn = false;
if (ghOk) {
  try {
    execFileSync('gh', ['auth', 'status'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
    ghLoggedIn = true;
  } catch { ghLoggedIn = false; }
}

// ── 1. evidence gate: gh dihitung bukti ───────────────────────────────────
{
  const { evidenceForContract } = await import('../src/core/evidence.ts');
  const { buildTaskContract } = await import('../src/task-contract.ts');
  const contract = buildTaskContract('apa repo yang paling aktif ku di github?');
  const res = evidenceForContract([{ action: 'gh', verified: true }], contract);
  check('evidence: gh verified → semua kriteria completed', res.length > 0 && res.every(r => r.status === 'completed'), JSON.stringify(res.map(r => r.status)));
  const resMcp = evidenceForContract([{ action: 'mcp_call', verified: true }], contract);
  check('evidence: mcp_call verified → completed', resMcp.every(r => r.status === 'completed'));
  const resNone = evidenceForContract([], contract);
  check('evidence: tanpa aksi → pending', resNone.every(r => r.status === 'pending'));
  const resFail = evidenceForContract([{ action: 'gh', verified: false, error: 'x' }], contract);
  check('evidence: gh gagal bukan bukti', resFail.every(r => r.status === 'pending'));
}

// ── 2. review engine: gh dihitung bukti ───────────────────────────────────
{
  const { runReview } = await import('../src/review-engine.ts');
  const { buildTaskContract } = await import('../src/task-contract.ts');
  const contract = buildTaskContract('apa repo yang paling aktif ku di github?');
  const review = runReview({
    contract,
    history: [{ action: 'gh', verified: true }],
    summary: 'Repo paling aktif: Kian1904/k (push terakhir 2026-12-21).',
  });
  check('review: gh verified → APPROVE', review.verdict === 'APPROVE', review.report.slice(0, 200));
  const reviewNone = runReview({ contract, history: [], summary: 'Repo paling aktif: Kian1904/k.' });
  check('review: tanpa aksi → REJECT', reviewNone.verdict === 'REJECT');
}

// ── 3. gh: TARGET harus owner/repo untuk issue/PR ─────────────────────────
{
  const gh = await import('../src/core/gh.ts');
  const bad = gh.runGhSub('issue_list', { target: 'Kian1904' });
  check('issue_list TARGET username → error jelas', bad.ok === false && /owner\/repo/.test(bad.error || ''), JSON.stringify(bad));
  const badPr = gh.runGhSub('pr_list', { target: 'Kian1904' });
  check('pr_list TARGET username → error jelas', badPr.ok === false && /owner\/repo/.test(badPr.error || ''));
  const badCreate = gh.runGhSub('issue_create', { target: 'Kian1904', title: 'x' });
  check('issue_create TARGET username → error jelas', badCreate.ok === false && /owner\/repo/.test(badCreate.error || ''));
}

// ── 4. gh repo_list: urut push terbaru + ada tanggal ──────────────────────
{
  if (ghOk && ghLoggedIn) {
    const gh = await import('../src/core/gh.ts');
    const rl = gh.ghRepoList(5);
    check('repo_list ok', rl.ok === true, rl.error || '');
    if (rl.ok && rl.out && !rl.out.startsWith('(')) {
      check('repo_list nyebut push terakhir', rl.out.includes('push terakhir'), rl.out.slice(0, 120));
      const dates = rl.out.split('\n').map(l => (l.match(/push terakhir (\d{4}-\d{2}-\d{2})/) || [])[1]).filter(Boolean);
      const sorted = dates.every((d, i) => i === 0 || dates[i - 1] >= d);
      check('repo_list urut paling baru', sorted, dates.join(','));
    }
  } else {
    console.log('  SKIP gh tidak ada — repo_list fungsional dilewati');
  }
}

// ── 5. run-task: gh gagal 5x berturut → stop ──────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'run-task.ts'), 'utf8');
  check('run-task: gh gagal 5x → stop', src.includes('gh gagal ${consecutiveFailures}x berturut-turut'));
}

// ── 6. test temp dirs tidak numpuk di repo ────────────────────────────────
{
  const bench = fs.readFileSync(path.join(ROOT, 'tests', 'test-benchmark.mjs'), 'utf8');
  const orch = fs.readFileSync(path.join(ROOT, 'tests', 'test-test-orchestrator-integration.mjs'), 'utf8');
  check('benchmark: TMP_HOME di os.tmpdir()', bench.includes("os.tmpdir(), 'kian-m58-'"));
  check('orchestrator: TMP_HOME di os.tmpdir()', orch.includes("os.tmpdir(), 'kian-m51-home-'"));
  check('orchestrator: WORK_DIR di os.tmpdir()', orch.includes("os.tmpdir(), 'kian-m51-work-'"));
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
