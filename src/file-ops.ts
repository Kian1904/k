// src/file-ops.ts — Operasi file aman/destruktif lewat satu pintu.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { isSafePath } from './utils/fs.js';
import { resolveWorkspacePath } from './core/workspace.ts';

const resolvedPath = (target: string): string => resolveWorkspacePath(target);

// ── Tipe hasil ──────────────────────────────────────────────────────────────
// inspectTarget punya bentuk yang bercabang (file / dir / binary / gagal).
// Dulu ini object literal tanpa bentuk yang jelas; di TS jadi discriminated
// union supaya pemanggil GAK BISA baca `info.lines` pada hasil yang bukan file.

export type TargetInfo =
  | { ok: false; error: string }
  | { ok: true; kind: 'dir_empty'; entries: number; sample: string[]; size: 0 }
  | { ok: true; kind: 'dir_nonempty'; entries: number; sample: string[]; size: 0 }
  | { ok: true; kind: 'file_binary'; size: number; content: null }
  | {
      ok: true;
      kind: 'file';
      size: number;
      lines: number;
      preview: string;
      more: number;
      content: string;
    };

export type FileOpResult = { ok: true } | { ok: false; error: string };

export type WriteOp = 'write' | 'append' | 'mkdir';
export type DestructiveOp = 'delete' | 'rename' | 'move';

export function inspectTarget(target: string): TargetInfo {
  if (!isSafePath(target)) return { ok: false, error: 'blocked' };
  const resolved = resolvedPath(target);
  if (!fs.existsSync(resolved)) return { ok: false, error: 'not_found' };
  let st;
  try { st = fs.statSync(resolved); } catch (err) { return { ok: false, error: (err as Error).message }; }
  if (st.isDirectory()) {
    let entries;
    try { entries = fs.readdirSync(resolved); } catch (err) { return { ok: false, error: (err as Error).message }; }
    return { ok: true, kind: entries.length === 0 ? 'dir_empty' : 'dir_nonempty', entries: entries.length, sample: entries.slice(0, 5), size: 0 };
  }
  let content;
  try { content = fs.readFileSync(resolved, 'utf8'); } catch { return { ok: true, kind: 'file_binary', size: st.size, content: null }; }
  const lines = content.split('\n');
  return { ok: true, kind: 'file', size: st.size, lines: lines.length, preview: lines.slice(0, 8).join('\n'), more: Math.max(0, lines.length - 8), content };
}

export function describeTarget(target: string, info: TargetInfo): string {
  if (!info.ok) {
    if (info.error === 'blocked') return `Path DIBLOKIR karena keumanan: ${target}`;
    if (info.error === 'not_found') return `File tidak ada: ${target}`;
    return `Gagal baca info ${target}: ${info.error}`;
  }
  if (info.kind === 'dir_empty') return `Direktori KOSONG: ${target}`;
  if (info.kind === 'dir_nonempty') return `Direktori TIDAK KOSONG: ${target} (${info.entries} isi: ${info.sample.join(', ')}${info.entries > 5 ? ', ...' : ''})`;
  if (info.kind === 'file_binary') return `File binary: ${target} (${info.size} byte, isi gak bisa ditampilin)`;
  return `File: ${target} (${info.size} byte, ${info.lines} baris)`;
}

export function rejectReason(target: string, info: TargetInfo): string | null {
  if (!info.ok) {
    if (info.error === 'blocked') return 'path diblokir karena keamanan';
    if (info.error === 'not_found') return 'file tidak ada';
    return `gagal baca info: ${info.error}`;
  }
  if (info.kind === 'dir_nonempty') return 'direktori tidak kosong — pakai bash dengan approval kalau memang mau dihapus rekursif';
  return null;
}

export function rejectWriteReason(target: string, op: string): string | null {
  if (!['write', 'append', 'mkdir'].includes(op)) return `operasi tidak dikenal: ${op}`;
  const resolved = resolvedPath(target);
  if (!isSafePath(target)) return 'path diblokir karena keamanan';
  if (op === 'write' && fs.existsSync(resolved)) return 'target sudah ada — write tidak boleh overwrite';
  if (op === 'mkdir' && fs.existsSync(resolved)) return 'direktori sudah ada';
  return null;
}

export function applySafeFileOp(op: string, target: string, content = ''): FileOpResult {
  const rejected = rejectWriteReason(target, op);
  if (rejected) return { ok: false, error: rejected };
  const resolved = resolvedPath(target);
  try {
    const parent = path.dirname(resolved);
    if (parent && !fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
    if (op === 'write') fs.writeFileSync(resolved, String(content), 'utf8');
    else if (op === 'append') fs.appendFileSync(resolved, String(content), 'utf8');
    else if (op === 'mkdir') fs.mkdirSync(resolved, { recursive: false });
    else return { ok: false, error: `operasi tidak dikenal: ${op}` };
    return { ok: true };
  } catch (err) { return { ok: false, error: (err as Error).message }; }
}

export function applyFileOp(op: string, target: string, dest?: string): FileOpResult {
  if (!isSafePath(target)) return { ok: false, error: 'path target diblokir karena keumanan' };
  const resolved = resolvedPath(target);
  if (!fs.existsSync(resolved)) return { ok: false, error: 'target sudah tidak ada' };
  if (op === 'delete') {
    try {
      const st = fs.statSync(resolved);
      if (st.isDirectory()) {
        if (fs.readdirSync(resolved).length > 0) return { ok: false, error: 'direktori tidak kosong — ditolak' };
        fs.rmdirSync(resolved);
      } else fs.unlinkSync(resolved);
      return { ok: true };
    } catch (err) { return { ok: false, error: (err as Error).message }; }
  }
  if (op === 'rename' || op === 'move') {
    if (!dest) return { ok: false, error: 'destinasi kosong' };
    if (!isSafePath(dest)) return { ok: false, error: 'path tujuan diblokir karena keumanan' };
    const resolvedDest = resolvedPath(dest);
    if (fs.existsSync(resolvedDest)) return { ok: false, error: `tujuan sudah ada: ${dest}` };
    try {
      const parent = path.dirname(resolvedDest);
      if (parent && !fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
      try { fs.renameSync(resolved, resolvedDest); } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
        fs.cpSync(resolved, resolvedDest, { recursive: true });
        fs.rmSync(resolved, { recursive: true, force: true });
      }
      return { ok: true };
    } catch (err) { return { ok: false, error: (err as Error).message }; }
  }
  return { ok: false, error: `operasi tidak dikenal: ${op}` };
}

// M44: auto-lint gate — setelah write/edit/append file JS. cek syntax.
// Kalau error, rollback ke konten sebelumnya dan kembalikkan pesan error.
export function lintAfterWrite(target: string, previousContent: string | null | undefined): FileOpResult & { rolledBack?: boolean } {
  const resolved = resolvedPath(target);
  const ext = target.split('.').pop()!.toLowerCase();
  if (!['js', 'mjs', 'cjs'].includes(ext)) return { ok: true };
  try {
    execFileSync(process.execPath, ['--check', resolved], { timeout: 10000, stdio: 'pipe' });
    return { ok: true };
  } catch (err) {
    const raw = (err as { stderr?: Buffer | string }).stderr ? String((err as { stderr?: Buffer | string }).stderr) : 'syntax error';
    const firstLine = raw.split(String.fromCharCode(10))[0];
    if (previousContent !== null && previousContent !== undefined) {
      try { fs.writeFileSync(resolved, previousContent, 'utf8'); } catch (e) { /* ignore */ }
      return { ok: false, error: 'LINT_FAIL: ' + firstLine + ' — file di-rollback ke versi sebelumnya.', rolledBack: true };
    }
    return { ok: false, error: 'LINT_FAIL: ' + firstLine, rolledBack: false };
  }
}
