// Written by K'
// Core execution boundary for safe/destructive file mutations.
//
// Tipe hasil memakai `FileOpResult` dari file-ops.ts (bukan `unknown`), jadi
// run-task.ts tidak perlu narrowing manual.
import { applySafeFileOp, applyFileOp, lintAfterWrite, type FileOpResult } from '../../file-ops.ts';

export interface ExecuteFilesDeps {
  applySafeFileOp?: (op: string, target: string, content: string) => FileOpResult;
  applyFileOp?: (op: string, target: string, dest?: string) => FileOpResult;
  lintAfterWrite?: (target: string, previousContent: string | null | undefined) => FileOpResult & { rolledBack?: boolean };
}

export function executeSafeMutation(action: string, target: string, content: string, deps: ExecuteFilesDeps = {}): FileOpResult {
  return (deps.applySafeFileOp || applySafeFileOp)(action, target, content);
}

export function executeDestructive(action: string, target: string, dest?: string, deps: ExecuteFilesDeps = {}): FileOpResult {
  return (deps.applyFileOp || applyFileOp)(action, target, dest);
}

export function lintWrittenFile(target: string, previousContent: string | null | undefined, deps: ExecuteFilesDeps = {}): FileOpResult & { rolledBack?: boolean } {
  return (deps.lintAfterWrite || lintAfterWrite)(target, previousContent);
}
