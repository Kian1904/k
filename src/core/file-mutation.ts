// Written by K'
/** Pure planning and history mapping for safe file mutations. */

export interface MutationPlanInput {
  action?: string;
  target?: string;
  before?: string;
  content?: string;
}

export interface MutationPlan {
  action?: string;
  target?: string;
  before: string;
  content: string;
  /** Isi final untuk write/append; null untuk action lain (mis. mkdir). */
  finalContent: string | null;
}

export function buildMutationPlan({ action, target, before = '', content = '' }: MutationPlanInput = {}): MutationPlan {
  let finalContent: string | null = null;
  if (action === 'write') finalContent = String(content);
  if (action === 'append') finalContent = String(before) + String(content);
  return { action, target, before: String(before), content: String(content), finalContent };
}

/** Hasil verifikasi (ok + reason). Tanpa index signature supaya `VerifyResult`
 *  dari verifier.ts (yang juga tidak punya) tetap kompatibel. */
export interface MutationVerification {
  ok?: boolean;
  reason?: string;
}

export interface MutationHistoryEntry {
  action?: string;
  target?: string;
  approved: true;
  verified: boolean;
  error?: unknown;
  [k: string]: unknown;
}

/**
 * Hasil eksekusi mutasi. Tipenya mengikuti `FileOpResult` dari file-ops.ts
 * (`{ok:true} | {ok:false,error}`) — hanya `error` yang dibaca di sini, sebagai
 * fallback pesan kalau verifikasi gagal.
 */
export interface MutationResult {
  ok?: boolean;
  error?: unknown;
}

export function buildMutationHistory(action: string, target: string, result: MutationResult = {}, verification: MutationVerification = {}): MutationHistoryEntry {
  return {
    action,
    target,
    approved: true,
    verified: verification.ok === true,
    error: verification.ok === true ? undefined : (verification.reason || result.error),
  };
}
