// Written by K'
// Core execution boundary for read/list_dir actions.
import { readFileRange, listDirSafe } from '../../utils/fs.js';
import { formatReadResult, normalizeListTarget, type ReadResult } from '../fs-actions.ts';

export interface ExecuteReadDeps {
  readFileRange?: (target: string, offset: number, limit: number) => ReadResult;
  listDirSafe?: (target: string) => string;
}

export function executeRead(target: string, offset = 1, limit = 400, deps: ExecuteReadDeps = {}): { result: ReadResult; label: string; content: string } {
  // `readFileRange` di utils/fs.js masih JS di luar include tsconfig — cast di
  // titik panggil supaya tipenya jelas tanpa menyebar `any`.
  const read = (deps.readFileRange || readFileRange) as (t: string, o: number, l: number) => ReadResult;
  const result = read(target, offset, limit);
  return { result, ...formatReadResult(target, result) };
}

export function executeListDir(target: string | undefined, deps: ExecuteReadDeps = {}): { target: string; listing: string } {
  const dir = normalizeListTarget(target);
  const list = (deps.listDirSafe || listDirSafe) as (t: string) => string;
  return { target: dir, listing: list(dir) };
}
