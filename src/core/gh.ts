// src/core/gh.ts — M110: GitHub CLI helpers buat action `gh` + identitas GitHub.
//
// Semua lewat binary `gh` (auth user urusan `gh auth login --web`).
// Read-only: auth_status, user, repo_list, issue_list, pr_list.
// Write (issue_create, pr_create): WAJIB approval di pemanggil.
import { execFileSync } from 'node:child_process';

export type GhSub =
  | 'auth_status' | 'user' | 'repo_list' | 'issue_list' | 'pr_list'
  | 'issue_create' | 'pr_create';

export const GH_READ_SUBS: GhSub[] = ['auth_status', 'user', 'repo_list', 'issue_list', 'pr_list'];
export const GH_WRITE_SUBS: GhSub[] = ['issue_create', 'pr_create'];
export const GH_SUBS: GhSub[] = [...GH_READ_SUBS, ...GH_WRITE_SUBS];

const TIMEOUT_MS = 15000;

function runGh(args: string[], cwd?: string): { ok: boolean; out: string; err: string } {
  try {
    const out = execFileSync('gh', args, {
      cwd,
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, out: String(out || '').trim(), err: '' };
  } catch (e: any) {
    const err = String(e?.stderr || e?.message || e || '');
    return { ok: false, out: String(e?.stdout || '').trim(), err: err.trim() };
  }
}

/** gh terinstall? (JANGAN pakai stdio:'ignore' — hasilnya null.) */
export function ghAvailable(): boolean {
  const r = runGh(['--version']);
  return r.ok && r.out.includes('gh');
}

/** Sudah login? */
export function ghAuthStatus(): { ok: boolean; loggedIn: boolean; detail: string } {
  const r = runGh(['auth', 'status']);
  const detail = (r.out + '\n' + r.err).trim();
  return { ok: r.ok, loggedIn: r.ok, detail };
}

/** Username + nama dari `gh api user`. */
export function ghUser(): { ok: boolean; login?: string; name?: string; error?: string } {
  const r = runGh(['api', 'user', '--jq', '{login: .login, name: .name}']);
  if (!r.ok) return { ok: false, error: r.err || 'gh api user gagal' };
  try {
    const j = JSON.parse(r.out);
    return { ok: true, login: j.login || undefined, name: j.name || undefined };
  } catch {
    return { ok: false, error: 'output gh api user bukan JSON' };
  }
}

/** Daftar repo milik user (urut paling baru di-push = paling aktif). */
export function ghRepoList(limit = 10): { ok: boolean; out: string; error?: string } {
  const r = runGh(['repo', 'list', '--limit', String(limit), '--json', 'nameWithOwner,description,visibility,pushedAt,updatedAt']);
  if (!r.ok) return { ok: false, out: '', error: r.err || 'gh repo list gagal' };
  try {
    const arr = JSON.parse(r.out);
    arr.sort((a: any, b: any) => new Date(b.pushedAt || 0).getTime() - new Date(a.pushedAt || 0).getTime());
    const lines = arr.map((x: any) => {
      const when = x.pushedAt ? ` — push terakhir ${String(x.pushedAt).slice(0, 10)}` : '';
      return `${x.nameWithOwner}${x.visibility ? ` [${x.visibility}]` : ''}${x.description ? ` — ${x.description}` : ''}${when}`;
    });
    return { ok: true, out: lines.join('\n') || '(belum ada repo)' };
  } catch {
    return { ok: true, out: r.out };
  }
}

function repoArgs(target?: string): string[] {
  return target && target.trim() ? ['--repo', target.trim()] : [];
}

/** Daftar issue. */
export function ghIssueList(target?: string, limit = 10): { ok: boolean; out: string; error?: string } {
  const r = runGh(['issue', 'list', ...repoArgs(target), '--limit', String(limit), '--json', 'number,title,state,url']);
  if (!r.ok) return { ok: false, out: '', error: r.err || 'gh issue list gagal' };
  try {
    const arr = JSON.parse(r.out);
    const lines = arr.map((x: any) => `#${x.number} [${x.state}] ${x.title}${x.url ? ` — ${x.url}` : ''}`);
    return { ok: true, out: lines.join('\n') || '(tidak ada issue)' };
  } catch {
    return { ok: true, out: r.out };
  }
}

/** Daftar PR. */
export function ghPrList(target?: string, limit = 10): { ok: boolean; out: string; error?: string } {
  const r = runGh(['pr', 'list', ...repoArgs(target), '--limit', String(limit), '--json', 'number,title,state,url']);
  if (!r.ok) return { ok: false, out: '', error: r.err || 'gh pr list gagal' };
  try {
    const arr = JSON.parse(r.out);
    const lines = arr.map((x: any) => `#${x.number} [${x.state}] ${x.title}${x.url ? ` — ${x.url}` : ''}`);
    return { ok: true, out: lines.join('\n') || '(tidak ada PR)' };
  } catch {
    return { ok: true, out: r.out };
  }
}

/** Bikin issue (WRITE — pemanggil wajib approval). */
export function ghIssueCreate(title: string, body?: string, target?: string): { ok: boolean; out: string; error?: string } {
  const args = ['issue', 'create', '--title', title, ...repoArgs(target)];
  if (body) args.push('--body', body);
  const r = runGh(args);
  if (!r.ok) return { ok: false, out: r.out, error: r.err || 'gh issue create gagal' };
  return { ok: true, out: r.out };
}

/** Bikin PR (WRITE — pemanggil wajib approval). */
export function ghPrCreate(title: string, body?: string, target?: string): { ok: boolean; out: string; error?: string } {
  const args = ['pr', 'create', '--title', title, ...repoArgs(target), '--fill'];
  if (body) args.push('--body', body);
  const r = runGh(args);
  if (!r.ok) return { ok: false, out: r.out, error: r.err || 'gh pr create gagal' };
  return { ok: true, out: r.out };
}

/** Target repo harus owner/repo — "Kian1904" doang bikin gh error & model ngulang. */
function badRepoTarget(target?: string): string | null {
  if (!target || !target.trim()) return null;
  if (/^[^/\s]+\/[^/\s]+$/.test(target.trim())) return null;
  return `TARGET "${target}" bukan owner/repo (contoh: Kian1904/k). Kalau belum tahu repo-nya, pakai SUB: repo_list dulu — jangan tebak.`;
}

/** Jalankan subcommand gh berdasarkan nama. */
export function runGhSub(sub: string, opts: { target?: string; title?: string; body?: string } = {}): { ok: boolean; out: string; error?: string } {
  const repoSubs = ['issue_list', 'pr_list', 'issue_create', 'pr_create'];
  if (repoSubs.includes(sub)) {
    const bad = badRepoTarget(opts.target);
    if (bad) return { ok: false, out: '', error: bad };
  }
  switch (sub) {
    case 'auth_status': {
      const a = ghAuthStatus();
      return a.ok ? { ok: true, out: a.detail || 'logged in' } : { ok: false, out: '', error: a.detail || 'belum login' };
    }
    case 'user': {
      const u = ghUser();
      if (!u.ok) return { ok: false, out: '', error: u.error };
      return { ok: true, out: `${u.login || '(tanpa login)'}${u.name ? ` — ${u.name}` : ''}` };
    }
    case 'repo_list':
      return ghRepoList();
    case 'issue_list':
      return ghIssueList(opts.target);
    case 'pr_list':
      return ghPrList(opts.target);
    case 'issue_create':
      if (!opts.title) return { ok: false, out: '', error: 'issue_create butuh TITLE' };
      return ghIssueCreate(opts.title, opts.body, opts.target);
    case 'pr_create':
      if (!opts.title) return { ok: false, out: '', error: 'pr_create butuh TITLE' };
      return ghPrCreate(opts.title, opts.body, opts.target);
    default:
      return { ok: false, out: '', error: `subcommand gh tidak dikenal: ${sub} (pilihan: ${GH_SUBS.join(', ')})` };
  }
}

/** Identitas GitHub ringkas buat prompt — null kalau gh gak ada / belum login. */
export function ghIdentityText(): string | null {
  if (!ghAvailable()) return null;
  const st = ghAuthStatus();
  if (!st.loggedIn) return null;
  const u = ghUser();
  if (!u.ok || !u.login) return null;
  return `GitHub: @${u.login}${u.name ? ` (${u.name})` : ''} — gh CLI terinstall & login`;
}

// M110: cache 60s — dipanggil tiap chat casual, jangan spawn gh tiap pesan.
let _profileCache: { text: string; ts: number } = { text: '', ts: 0 };
const PROFILE_TTL_MS = 60_000;

/**
 * Blok profil GitHub buat prompt casual: login + repo terakhir.
 * Null kalau gh tidak ada / belum login.
 */
export function ghProfileContext(): string | null {
  const now = Date.now();
  if (_profileCache.text && now - _profileCache.ts < PROFILE_TTL_MS) return _profileCache.text;
  const id = ghIdentityText();
  if (!id) return null;
  const repos = ghRepoList(5);
  const lines = [id];
  if (repos.ok && repos.out) {
    lines.push('Repo GitHub terakhir:');
    for (const l of repos.out.split('\n').slice(0, 5)) lines.push(`- ${l}`);
  }
  const text = lines.join('\n');
  _profileCache = { text, ts: now };
  return text;
}
