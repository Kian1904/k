// Written by K'
// M91: core execution boundary for `grep` action — cari teks/regex di file.
//
// - PATTERN: regex (fallback: literal kalau regex-nya invalid) — case-sensitive.
// - PATH: file atau direktori (default '.').
// - INCLUDE: glob filter nama file / path relatif (opsional, mis. *.ts).
// Batas: 80 match (configurable), file > 1 MB di-skip, file binary (ada NUL) di-skip.

import fs from 'node:fs';
import path from 'node:path';
import { getWorkspaceRoot } from '../workspace.ts';
import { isSafePath } from '../../utils/fs.js';
import { globToRegExp } from './glob.ts';

export interface GrepMatch {
  file: string;
  line: number;
  text: string;
}

export interface GrepOptions {
  base?: string;
  path?: string;
  include?: string;
  limit?: number;
}

export interface GrepResult {
  ok: boolean;
  matches: GrepMatch[];
  total: number;
  truncated: boolean;
  error?: string;
}

const DEFAULT_LIMIT = 80;
const MAX_FILE_BYTES = 1_000_000;
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn']);

function compile(pattern: string): RegExp | null {
  try { return new RegExp(pattern); } catch { /* coba literal */ }
  try { return new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); } catch { return null; }
}

function walkFiles(dir: string, base: string, out: string[]): void {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walkFiles(full, base, out);
    } else if (e.isFile()) {
      out.push(path.relative(base, full).split(path.sep).join('/'));
    }
  }
}

export function grepFiles(pattern: string, opts: GrepOptions = {}): GrepResult {
  const pat = String(pattern ?? '');
  if (!pat) return { ok: false, matches: [], total: 0, truncated: false, error: 'PATTERN kosong' };
  const re = compile(pat);
  if (!re) return { ok: false, matches: [], total: 0, truncated: false, error: `pola grep invalid: ${pat}` };

  const base = path.resolve(opts.base || getWorkspaceRoot());
  const limit = Math.max(1, Math.min(Math.floor(opts.limit ?? DEFAULT_LIMIT) || DEFAULT_LIMIT, 1000));
  const incRe = opts.include ? globToRegExp(opts.include) : null;

  let targets: string[] = [];
  try {
    const relPath = String(opts.path || '.').trim() || '.';
    const full = path.resolve(base, relPath);
    if (!fs.existsSync(full)) return { ok: false, matches: [], total: 0, truncated: false, error: `path tidak ditemukan: ${relPath}` };
    const st = fs.statSync(full);
    if (st.isFile()) {
      targets = [path.relative(base, full).split(path.sep).join('/')];
    } else {
      walkFiles(full, base, targets);
    }
  } catch (err) {
    return { ok: false, matches: [], total: 0, truncated: false, error: (err as Error).message };
  }

  const safeTargets = targets.filter((rel) => isSafePath(rel));
  const filtered = incRe
    ? safeTargets.filter((rel) => incRe.test(rel) || incRe.test(path.posix.basename(rel)))
    : safeTargets;

  const matches: GrepMatch[] = [];
  let total = 0;
  for (const rel of filtered) {
    const full = path.join(base, rel);
    try {
      const st = fs.statSync(full);
      if (st.size > MAX_FILE_BYTES) continue;
      const buf = fs.readFileSync(full);
      if (buf.includes(0)) continue; // binary
      const lines = buf.toString('utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!re.test(line)) continue;
        total++;
        if (matches.length < limit) matches.push({ file: rel, line: i + 1, text: line.trim().slice(0, 200) });
      }
    } catch { /* file tak terbaca → skip */ }
  }
  return { ok: true, matches, total, truncated: total > limit };
}
