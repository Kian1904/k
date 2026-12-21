// src/core/git-context.ts — M110: git CLI context (repo scope).
//
// Bukan tool/action baru — inject command reference + status repo ke prompt
// agent, biar model bisa pake git CLI via ACTION: bash tanpa hafal syntax.
// Auth (token, device flow) urusan git CLI sendiri, KIAN cuma bantu guidance.
//
// Dipanggil di plan.ts setiap planStep → hasilnya di-cache per cwd biar
// ga jalan git status tiap LLM call di repo besar.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { getWorkspaceRoot } from './workspace.ts';

let _cached = { cwd: '', text: '', ts: 0 };
const CACHE_TTL_MS = 60_000; // valid 60 detik

function git(args: string[], cwd: string, timeout = 5000): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch { return null; }
}

interface GitRepoInfo {
  branch: string;
  remote: string | null;
  remoteUrl: string | null;
  dirty: number; // jumlah file berubah
  commitCount: number;
  recentCommits: { hash: string; msg: string }[];
  hasGh: boolean;
  ghAuth: boolean;
  ghLogin: string | null;
  hasCredentialHelper: boolean;
}

/** Deteksi apakah cwd ada di dalam git repo. */
export function isGitRepo(cwd?: string): boolean {
  const root = cwd || getWorkspaceRoot();
  return fs.existsSync(path.join(root, '.git'));
}

/** Ambil info repo (synchronous, cache 60s per cwd). */
export function getRepoInfo(cwd?: string): GitRepoInfo | null {
  const root = cwd || getWorkspaceRoot();
  const now = Date.now();
  if (_cached.cwd === root && (now - _cached.ts) < CACHE_TTL_MS && _cached.text) {
    return JSON.parse(_cached.text);
  }
  if (!isGitRepo(root)) return null;

  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], root) || 'unknown';
  const remote = git(['remote', 'get-url', 'origin'], root);
  const remoteName = git(['remote'], root)?.split('\n')[0] || null;
  const dirtyRaw = git(['status', '--porcelain'], root);
  const dirty = dirtyRaw ? dirtyRaw.split('\n').filter(Boolean).length : 0;
  const logRaw = git(['log', '--oneline', '-5'], root);
  const recentCommits = logRaw
    ? logRaw.split('\n').filter(Boolean).map((l) => {
        const m = l.match(/^(\S+)\s+(.*)/);
        return m ? { hash: m[1], msg: m[2] } : { hash: '', msg: l };
      })
    : [];
  const commitCountRaw = git(['rev-list', '--count', 'HEAD'], root);
  const commitCount = commitCountRaw ? Number(commitCountRaw) || 0 : 0;

  // Auth check
  // M110 fix: stdio:'ignore' bikin execFileSync balikin null → .includes() throw
  // → selalu disimpulkan gh tidak ada. Cek tanpa stdio ignore.
  const hasGh = (() => {
    try {
      return execFileSync('gh', ['--version'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).includes('gh');
    } catch { return false; }
  })();
  // M110 fix: dulu `git(['auth','status'])` — itu perintah git, bukan gh. Selalu false.
  const ghAuth = hasGh && (() => {
    try {
      return execFileSync('gh', ['auth', 'status'], { cwd: root, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }).includes('Logged in');
    } catch { return false; }
  })();
  const hasCredentialHelper = (() => {
    const out = git(['config', '--global', 'credential.helper'], root);
    return out !== null && out.length > 0;
  })();
  // M110: identitas GitHub (username) — biar "akun github ku apa?" dijawab
  // dari data, bukan "gak tau".
  const ghLogin = ghAuth ? (() => {
    try {
      const out = execFileSync('gh', ['api', 'user', '--jq', '.login'], { cwd: root, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
      return String(out || '').trim() || null;
    } catch { return null; }
  })() : null;

  const info: GitRepoInfo = { branch, remote, remoteUrl: remote, dirty, commitCount, recentCommits, hasGh, ghAuth, ghLogin, hasCredentialHelper };
  _cached = { cwd: root, text: JSON.stringify(info), ts: now };
  return info;
}

/** Format blok git context buat prompt agent. */
export function formatGitContext(cwd?: string): string | null {
  const info = getRepoInfo(cwd);
  if (!info) return null;

  const lines: string[] = [];
  lines.push(`## Git context (repo scope)`);

  const remoteLabel = info.remote ? info.remote : '(no remote)';
  const dirtyLabel = info.dirty > 0 ? ` | Dirty: ${info.dirty} file` : '';
  lines.push(`Branch: ${info.branch} | Remote: ${remoteLabel}${dirtyLabel}`);
  if (info.ghLogin) lines.push(`GitHub: @${info.ghLogin} (gh CLI login)`);
  else if (info.hasGh) lines.push(`GitHub CLI: terinstall${info.ghAuth ? ' & login' : ', belum login (gh auth login --web)'}`);

  if (info.recentCommits.length > 0) {
    lines.push(`Recent: ${info.recentCommits.map((c) => `${c.hash} "${c.msg.slice(0, 60)}"`).join(', ')}`);
  }

  lines.push(``);
  lines.push(`GIT CLI (pakai ACTION: bash — jangan lupa approval di mode safe):`);
  lines.push(`  see:   git status | git log --oneline | git diff | git show HEAD | git branch -a`);
  lines.push(`  make:  git commit -am "pesan" | git checkout -b <name> | git init`);
  lines.push(`  edit:  git mv/rm | git revert HEAD | git add -p | git reset HEAD <file>`);
  lines.push(`  push:  git push origin <branch> | git pull | git fetch`);

  // Auth guidance
  if (info.remote) {
    const authed = info.ghAuth || info.hasCredentialHelper;
    if (!authed) {
      lines.push(``);
      if (info.hasGh) {
        lines.push(`  ⚠ Git remote terdeteksi tapi belum login. Jalankan: ACTION: bash COMMAND: gh auth login --web`);
        lines.push(`    (link device flow akan muncul, buka di browser, login GitHub, paste kode.)`);
      } else {
        lines.push(`  ⚠ Remote terdeteksi tapi git credential helper belum diset.`);
        lines.push(`    Kalau push ditolak: git config --global credential.helper store && git push`);
        lines.push(`    (masukin username/PAT sekali, disimpan.)`);
      }
    }
  }

  return lines.join('\n');
}

/** Cek auth — return string guidance kalo belum, null kalo udah. */
export function checkGitAuth(): string | null {
  const root = getWorkspaceRoot();
  if (!isGitRepo(root)) return null;
  const info = getRepoInfo(root);
  if (!info || !info.remote) return null;
  if (info.ghAuth || info.hasCredentialHelper) return null;
  if (info.hasGh) return 'Jalankan `gh auth login --web` (device flow) untuk login GitHub.';
  return 'Set git credential helper: `git config --global credential.helper store` lalu push sekali untuk masukin PAT.';
}
