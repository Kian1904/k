// Written by K'
/**
 * Pure completion decision. It evaluates facts supplied by the task loop and
 * never performs I/O, prints, calls the model, or writes the journal.
 */

/** Satu item checklist yang dipakai gate (status 'completed' = selesai). */
export interface ChecklistItem {
  status?: string;
  [k: string]: unknown;
}

export interface CompletionChecklist {
  items?: ChecklistItem[];
}

/** Satu langkah history yang dicek `verified`. */
export interface CompletionHistoryItem {
  action?: string;
  verified?: boolean;
  error?: string;
  [k: string]: unknown;
}

/** Hasil evidence per kriteria kontrak. */
export interface CompletionEvidenceItem {
  status?: string;
  [k: string]: unknown;
}

export interface CompletionContract {
  acceptance?: unknown[];
  [k: string]: unknown;
}

export interface CompletionTestResult {
  required?: boolean;
  passed?: boolean;
  summary?: string;
  [k: string]: unknown;
}

export interface CompletionReview {
  verdict?: string;
  [k: string]: unknown;
}

export interface EvaluateCompletionInput {
  checklist?: CompletionChecklist | null;
  summary?: string;
  history?: CompletionHistoryItem[];
  contract?: CompletionContract | null;
  evidence?: CompletionEvidenceItem[];
  testResult?: CompletionTestResult | null;
  review?: CompletionReview | null;
}

/**
 * Hasil keputusan gate.
 *
 * `approved` menentukan lanjut/berhenti; `reason` selalu ada supaya loop bisa
 * melaporkan kenapa ditolak. Field `evidence`/`testResult`/`review` diteruskan
 * apa adanya supaya pemanggil tidak perlu menyimpan salinannya sendiri.
 */
export interface CompletionDecision {
  approved: boolean;
  reason: string;
  evidence?: CompletionEvidenceItem[];
  testResult?: CompletionTestResult | null;
  review?: CompletionReview | null;
}

/**
 * M107: cari aksi gagal yang BELUM "terpulihkan". Sebelumnya `history.find(verified===false)`
 * bikin satu kegagalan lama (mis. write ke file yang sudah ada) nge-block done
 * selamanya — padahal setelah itu file udah dibaca ulang + dijalankan sukses.
 * Kegagalan dianggap selesai kalau ada aksi terverifikasi SETELAHNYA dengan
 * target yang sama atau action yang sama.
 */
function unresolvedFailure(history: CompletionHistoryItem[] = []): CompletionHistoryItem | undefined {
  const items = Array.isArray(history) ? history : [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || item.verified !== false) continue;
    const target = (item as Record<string, unknown>).target;
    const action = item.action;
    const recovered = items.slice(i + 1).some((h) => {
      if (!h || h.verified !== true) return false;
      const hTarget = (h as Record<string, unknown>).target;
      if (target && hTarget === target) return true;
      if (action && h.action === action) return true;
      return false;
    });
    if (!recovered) return item;
  }
  return undefined;
}

export function evaluateCompletion({
  checklist = null,
  summary = '',
  history = [],
  contract = null,
  evidence = [],
  testResult = null,
  review = null,
}: EvaluateCompletionInput = {}): CompletionDecision {
  if (checklist && Array.isArray(checklist.items) && checklist.items.some(item => item.status !== 'completed')) {
    return reject('checklist masih pending', { evidence, testResult, review });
  }
  if (typeof summary !== 'string' || !summary.trim()) {
    return reject('summary kosong', { evidence, testResult, review });
  }
  const failed = unresolvedFailure(history);
  if (failed) {
    return reject(`aksi ${failed.action || 'unknown'} belum terverifikasi: ${failed.error || 'hasil gagal'}`, { evidence, testResult, review });
  }
  if (testResult?.required && testResult.passed !== true) {
    return reject(`test project gagal: ${testResult.summary || 'hasil tidak lulus'}`, { evidence, testResult, review });
  }
  const pending = evidence.filter(item => item && item.status !== 'completed');
  if (pending.length > 0 || ((contract?.acceptance?.length ?? 0) > 0 && evidence.length === 0)) {
    return reject('evidence contract belum lengkap', { evidence, testResult, review });
  }
  if (review && String(review.verdict).toLowerCase() === 'reject') {
    return reject('independent review menolak hasil', { evidence, testResult, review });
  }
  return { approved: true, reason: 'semua completion gate lolos', evidence, testResult, review };
}

function reject(reason: string, details: { evidence?: CompletionEvidenceItem[]; testResult?: CompletionTestResult | null; review?: CompletionReview | null }): CompletionDecision {
  return { approved: false, reason, ...details };
}
