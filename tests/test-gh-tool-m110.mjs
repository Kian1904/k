// tests/test-gh-tool-m110.mjs — M110: action `gh` + identitas GitHub di prompt.
//
// Bukti live: agent bilang "tidak punya akses" padahal gh terinstall & login.
// Fix: tool `gh` (read-only + write lewat approval) + username GitHub di
// git context + profil GitHub di mode casual.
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

// ── 1. Registry ────────────────────────────────────────────────────────────
{
  const reg = await import('../src/core/tool-registry.ts');
  const t = reg.getTool('gh');
  check('tool gh terdaftar di registry', Boolean(t));
  check('tool gh ada di toolNames()', reg.toolNames().includes('gh'));
  check('format nyebut SUB', String(t?.format || '').includes('SUB:'));
  check('format nyebut read-only subs', String(t?.format || '').includes('repo_list'));
}

// ── 2. Parser plan.ts ──────────────────────────────────────────────────────
{
  const { planStep } = await import('../src/plan.ts');
  const ask = async () => 'REASONING: cek akun\nACTION: gh\nSUB: user';
  const step = await planStep(ask, { instruction: 'akun github gw apa?', fileSnapshot: '', history: [] });
  check('planStep parse ACTION: gh', step.action === 'gh');
  check('SUB kebaca', step.sub === 'user', String(step.sub));

  const ask2 = async () => 'REASONING: bikin issue\nACTION: gh\nSUB: issue_create\nTITLE: bug A\nBODY: isi bug\nTARGET: Kian1904/k';
  const step2 = await planStep(ask2, { instruction: 'bikin issue', fileSnapshot: '', history: [] });
  check('issue_create: TITLE/BODY/TARGET kebaca', step2.title === 'bug A' && step2.body === 'isi bug' && step2.target === 'Kian1904/k', JSON.stringify(step2));

  let threw = false;
  try {
    await planStep(async () => 'REASONING: x\nACTION: gh', { instruction: 'x', fileSnapshot: '', history: [] });
  } catch { threw = true; }
  check('ACTION: gh tanpa SUB → error', threw);
}

// ── 3. run-task: gh write wajib approval ───────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'run-task.ts'), 'utf8');
  check('run-task: handler gh ada', src.includes("step.action === 'gh'"));
  check('run-task: write pakai GH_WRITE_SUBS', src.includes('GH_WRITE_SUBS'));
  check('run-task: write minta approval forceAsk', src.includes('askApproval(`gh ${sub}`, { forceAsk: true })'));
}

// ── 4. git-context: identitas GitHub ──────────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'core', 'git-context.ts'), 'utf8');
  check('git-context: ghLogin ada di info', src.includes('ghLogin'));
  check('git-context: format nyebut GitHub', src.includes('GitHub: @'));

  if (ghOk) {
    const { getRepoInfo, formatGitContext } = await import('../src/core/git-context.ts');
    const info = getRepoInfo(ROOT);
    check('getRepoInfo: hasGh true', info?.hasGh === true);
    const ctx = formatGitContext(ROOT);
    check('formatGitContext: nyebut GitHub CLI/login', /GitHub(:| CLI)/.test(String(ctx)));
  } else {
    console.log('  SKIP gh tidak ada — cek fungsional git-context dilewati');
  }
}

// ── 5. casual: profil GitHub di-inject ────────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'run-casual.js'), 'utf8');
  check('casual: import ghProfileContext', src.includes('ghProfileContext'));
  check('casual: githubText masuk CASUAL_SYSTEM', src.includes('${githubText}'));
  check('casual: larang bilang tidak punya akses', src.includes('jangan bilang tidak punya akses'));
}

// ── 6. helper gh.ts fungsional ────────────────────────────────────────────
{
  const gh = await import('../src/core/gh.ts');
  check('ghAvailable() konsisten dgn gh --version', gh.ghAvailable() === ghOk);
  check('GH_SUBS lengkap 7', gh.GH_SUBS.length === 7, String(gh.GH_SUBS.length));
  check('read subs 5', gh.GH_READ_SUBS.length === 5);
  check('write subs 2', gh.GH_WRITE_SUBS.length === 2);

  if (ghOk) {
    const st = gh.ghAuthStatus();
    check('ghAuthStatus() jalan', typeof st.loggedIn === 'boolean');
    const u = gh.ghUser();
    check('ghUser() bentuk valid', u.ok ? Boolean(u.login) : Boolean(u.error));
  }
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
