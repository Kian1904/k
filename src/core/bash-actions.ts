// Written by K'
/** Pure formatting and history mapping for bash actions. */

/**
 * Hasil command yang dipakai formatter.
 *
 * Sengaja TIDAK punya index signature: kalau ada, `CommandResult` dari bash.ts
 * (yang tidak punya index signature) jadi tidak kompatibel. Field-nya
 * `optional` supaya hasil apa pun yang berbentuk serupa bisa masuk.
 */
export interface BashResultLike {
  code?: number | string | null;
  ok?: boolean;
  stdout?: string;
  stderr?: string;
  truncated?: boolean;
}

/** Hasil verifikasi (ok + reason). */
export interface BashVerificationLike {
  ok?: boolean;
  reason?: string;
}

export interface BashHistoryEntry {
  action: 'bash';
  command: string;
  approved: true;
  result: BashResultLike;
  verified: boolean;
  error?: string;
  [k: string]: unknown;
}

export function buildBashHistory(command: string, result: BashResultLike = {}, verification: BashVerificationLike = {}): BashHistoryEntry {
  return {
    action: 'bash',
    command,
    approved: true,
    result,
    verified: verification.ok === true,
    error: verification.ok === true ? undefined : verification.reason,
  };
}

export function formatBashOutput(command: string, result: BashResultLike = {}): string {
  return [
    `Command executed: ${command}`,
    `Exit code: ${result.code ?? 'unknown'}`,
    `Stdout: ${result.stdout || '(kosong)'}`,
    result.stderr ? `Stderr: ${result.stderr}` : '',
  ].filter(Boolean).join('\n');
}
