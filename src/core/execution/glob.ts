// Written by K'
// M91: core execution boundary for `glob` action — cari file berdasar pola nama.
//
// Implementasi sendiri (walk + regex), bukan fs.globSync: perilakunya sama di
// semua Node yang didukung (engines >= 22.5) dan kita bisa mengatur folder
// berat (node_modules/.git) tanpa bergantung detail versi.
// Path di luar workspace / kena blokir keamanan (isSafePath) di-skip.

import fs from 'node:fs';
import path from 'node:path';
import { getWorkspaceRoot } from '../workspace.ts';
import { isSafePath } from '../../utils/fs.js';

export interface GlobOptions {
  /** Root pencarian (default: workspace root). */
  base?: string;
  /** Maks hasil yang dikembalikan (default 200, cap 1000). */
  limit?: number;
}

export interface GlobResult {
  ok: boolean;
  matches: string[];
  total: number;
  truncated: boolean;
  error?: string;
}

const DEFAULT_LIMIT = 200;
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn']);

/** ubah pola glob jadi RegExp (mendukung *, **, ?, {a,b}). */
export function globToRegExp(pattern: string): RegExp {
  const p = String(pattern ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '*') {
      if (p[i + 1] === '*') {
        i++;
        if (p[i + 1] === '/') { i++; re += '(?:.*/)?'; }
        else re += '.*';
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else if (ch === '{') {
      const close = p.indexOf('}', i);
      if (close === -1) { re += '\\{'; continue; }
      const alts = p.slice(i + 1, close).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&'));
      re += `(?:${alts.join('|')})`;
      i = close;
    } else if ('.+^$()|[]\\'.includes(ch)) {
      re += '\\' + ch;
    } else {
      re += ch;
    }
  }
  return new RegExp(`^${re}$`);
}

function walk(dir: string, base: string, out: string[]): void {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(full, base, out);
    } else if (e.isFile()) {
      out.push(rel);
    }
  }
}

export function globFiles(pattern: string, opts: GlobOptions = {}): GlobResult {
  const pat = String(pattern ?? '').trim();
  if (!pat) return { ok: false, matches: [], total: 0, truncated: false, error: 'PATTERN kosong' };

  const base = path.resolve(opts.base || getWorkspaceRoot());
  const limit = Math.max(1, Math.min(Math.floor(opts.limit ?? DEFAULT_LIMIT) || DEFAULT_LIMIT, 1000));
  let re: RegExp;
  try { re = globToRegExp(pat); } catch (err) { return { ok: false, matches: [], total: 0, truncated: false, error: `pola glob invalid: ${(err as Error).message}` }; }

  try {
    const all: string[] = [];
    walk(base, base, all);
    const hits = all.filter((rel) => re.test(rel) && isSafePath(rel)).sort();
    return { ok: true, matches: hits.slice(0, limit), total: hits.length, truncated: hits.length > limit };
  } catch (err) {
    return { ok: false, matches: [], total: 0, truncated: false, error: (err as Error).message };
  }
}
