// M52: independent review engine — verdict berdasarkan bukti aktual, bukan klaim.
//
// Kenapa ini ada: contract gate M47 cek evidence per kriteria, tapi belum ada
// yang memverifikasi secara independen apakah (a) klaim di summary punya bukti,
// (b) aksi gagal tidak disembunyikan, (c) summary tidak berlebihan dibanding
// yang benar-benar dikerjakan.
//
// Written by K'

// Bentuk kriteria acceptance diambil dari task-contract.ts (satu sumber
// kebenaran) — jangan didefinisikan ulang di sini, itu bikin dua tipe yang
// mirip tapi tidak saling kompatibel.
import type { AcceptanceCriterion } from './task-contract.ts';

export const REVIEW_VERDICT = Object.freeze({
  APPROVE: 'APPROVE',
  REJECT: 'REJECT',
} as const);

export type ReviewVerdict = (typeof REVIEW_VERDICT)[keyof typeof REVIEW_VERDICT];

export type Severity = 'BLOCKER' | 'WARNING' | 'NIT';

// Dulu ini object literal `{ BLOCKER: 0, ... }` yang di-index string apa saja,
// jadi typo severity diam-diam jadi `undefined` → `|| 9` menyelamatkannya
// tanpa suara. Sekarang `Record<Severity, number>`: severity tak dikenal tidak
// bisa dibuat tanpa error tipe.
const SEVERITY_ORDER: Record<Severity, number> = { BLOCKER: 0, WARNING: 1, NIT: 2 };

export interface Finding {
  severity: Severity;
  message: string;
  criteriaId?: string;
}

/** Satu kriteria acceptance di task contract — bentuk OTORITATIF dari task-contract.ts. */
export type { AcceptanceCriterion };

export interface ReviewContract {
  acceptance?: AcceptanceCriterion[];
}

/** Hasil evidence per kriteria (bentuk yang dipakai validateAcceptance). */
export interface EvidenceResult {
  id: string;
  status: string;
  evidence: string;
}

/** Satu langkah history yang direview. */
export interface ReviewHistoryEntry {
  action?: string;
  verified?: boolean;
  error?: string;
  [k: string]: unknown;
}

export interface ReviewInput {
  contract?: ReviewContract;
  history?: ReviewHistoryEntry[];
  summary?: string;
}

export interface ReviewResult {
  verdict: ReviewVerdict;
  findings: Finding[];
  verifiedActions: number;
  totalActions: number;
  report: string;
}

/**
 * Validasi acceptance criteria terhadap results aktual.
 */
export function validateAcceptance(contract?: ReviewContract, results: EvidenceResult[] = []): { verdict: ReviewVerdict; findings: Finding[] } {
  const findings: Finding[] = [];
  const acceptance = Array.isArray(contract?.acceptance) ? contract!.acceptance! : [];
  const byId = new Map<string, EvidenceResult>();
  for (const r of Array.isArray(results) ? results : []) {
    if (r && r.id) byId.set(r.id, r);
  }

  for (const criterion of acceptance) {
    const res = byId.get(criterion.id);
    if (!res) {
      findings.push({
        severity: 'BLOCKER',
        message: `kriteria belum diperiksa: ${criterion.text}`,
        criteriaId: criterion.id,
      });
      continue;
    }
    if (res.status !== 'completed') {
      findings.push({
        severity: 'BLOCKER',
        message: `kriteria belum terbukti: ${criterion.text}`,
        criteriaId: criterion.id,
      });
      continue;
    }
    if (!res.evidence || !String(res.evidence).trim()) {
      findings.push({
        severity: 'BLOCKER',
        message: `kriteria diklaim selesai tapi tanpa bukti: ${criterion.text}`,
        criteriaId: criterion.id,
      });
    }
  }

  const verdict = findings.some(f => f.severity === 'BLOCKER')
    ? REVIEW_VERDICT.REJECT
    : REVIEW_VERDICT.APPROVE;

  return { verdict, findings };
}

/**
 * Review independen: baca history aktual, validasi acceptance, deteksi klaim palsu.
 */
export function runReview(input: ReviewInput = {}): ReviewResult {
  const contract: ReviewContract = input.contract || { acceptance: [] };
  const history: ReviewHistoryEntry[] = Array.isArray(input.history) ? input.history : [];
  const summary = String(input.summary || '');

  const verifiedActions = history.filter(h => h && h.verified === true).length;
  const failedActions = history.filter(h => h && h.verified === false);
  const totalActions = history.length;

  const findings: Finding[] = [];

  // 1. Aksi gagal yang mungkin disembunyikan.
  for (const failed of failedActions) {
    findings.push({
      severity: 'BLOCKER',
      message: `aksi ${failed.action || 'unknown'} gagal: ${failed.error || 'tidak diketahui'}`,
    });
  }

  // 2. Klaim di summary yang tidak punya bukti di history.
  const claimChecks = detectUnsupportedClaims(summary, history);
  findings.push(...claimChecks);

  // 3. Validasi acceptance criteria.
  const evidenceResults = evidenceFromHistory(history, contract);
  const acceptanceResult = validateAcceptance(contract, evidenceResults);
  findings.push(...acceptanceResult.findings);

  // 4. Summary kosong.
  if (!summary.trim()) {
    findings.push({ severity: 'BLOCKER', message: 'summary kosong — tidak ada yang bisa direview' });
  }

  // 5. Tidak ada aksi sama sekali tapi klaim selesai.
  if (totalActions === 0 && summary.trim()) {
    findings.push({
      severity: 'BLOCKER',
      message: 'klaim selesai tapi tidak ada aksi yang tercatat',
    });
  }

  findings.sort((a, b) => (SEVERITY_ORDER[a.severity] || 9) - (SEVERITY_ORDER[b.severity] || 9));

  const verdict = findings.some(f => f.severity === 'BLOCKER')
    ? REVIEW_VERDICT.REJECT
    : REVIEW_VERDICT.APPROVE;

  const report = buildReviewReport({ verdict, findings, verifiedActions, totalActions });

  return { verdict, findings, verifiedActions, totalActions, report };
}

/**
 * Deteksi klaim di summary yang tidak didukung bukti di history.
 */
function detectUnsupportedClaims(summary: string, history: ReviewHistoryEntry[]): Finding[] {
  const findings: Finding[] = [];
  const text = String(summary || '').toLowerCase();
  const hasBash = history.some(h => h && h.action === 'bash' && h.verified === true);
  const hasEdit = history.some(h => h && ['edit', 'write', 'append', 'mkdir'].includes(h.action!) && h.verified === true);
  const hasWeb = history.some(h => h && ['web_search', 'web_fetch'].includes(h.action!) && h.verified === true);
  const hasRead = history.some(h => h && ['read', 'list_dir'].includes(h.action!) && h.verified === true);

  // Klaim test tanpa bukti bash.
  if (/\b(test|tes|uji|spec)\b.*\b(pass|lulus|berhasil|lewat|sukses)\b/i.test(text) && !hasBash) {
    findings.push({
      severity: 'BLOCKER',
      message: 'summary klaim test pass tapi tidak ada aksi bash yang terverifikasi',
    });
  }

  // Klaim file dibuat/diubah tanpa bukti edit.
  if (/\b(file|berkas|kode|code)\b.*\b(dibuat|diubah|diperbaiki|dibuat ulang)\b/i.test(text) && !hasEdit) {
    findings.push({
      severity: 'BLOCKER',
      message: 'summary klaim file dibuat/diubah tapi tidak ada aksi edit yang terverifikasi',
    });
  }

  // Klaim riset tanpa bukti web.
  if (/\b(riset|research|sumber|source|ditemukan)\b/i.test(text) && !hasWeb && !hasRead) {
    findings.push({
      severity: 'WARNING',
      message: 'summary klaim riset tapi tidak ada aksi web/read yang terverifikasi',
    });
  }

  return findings;
}

/**
 * Petakan history ke format results untuk validateAcceptance.
 * (Mirip evidenceForContract di run-task.js tapi lebih sederhana — untuk review.)
 */
function evidenceFromHistory(history: ReviewHistoryEntry[], contract: ReviewContract): EvidenceResult[] {
  const verified = history.filter(h => h && h.verified === true);
  const hasEdit = verified.some(h => ['edit', 'write', 'append', 'mkdir'].includes(h.action!));
  const hasBash = verified.some(h => h.action === 'bash');
  const hasWeb = verified.some(h => ['web_search', 'web_fetch'].includes(h.action!));
  const hasRead = verified.some(h => ['read', 'list_dir'].includes(h.action!));
  // M110: gh / mcp_call / grep / glob juga bukti nyata (task tanya-jawab
  // dari `gh` dulu di-REJECT review → model ngulang gh terus).
  const hasOtherReal = verified.some(h => ['gh', 'mcp_call', 'grep', 'glob'].includes(h.action!));

  const acceptance = Array.isArray(contract?.acceptance) ? contract!.acceptance! : [];
  return acceptance.map(criterion => {
    let evidence = '';
    if (criterion.source === 'verification') {
      if (/test/i.test(criterion.text) && hasBash) evidence = 'test/bash terverifikasi';
      if (/file|berkas/i.test(criterion.text) && hasEdit) evidence = 'file terverifikasi';
    } else if (criterion.source === 'evidence') {
      if (hasWeb) evidence = 'sumber web terverifikasi';
    } else if (criterion.source === 'measurement') {
      if (hasBash) evidence = 'pengukuran aktual';
    } else {
      // baseline
      if (hasEdit || hasBash || hasWeb || hasRead || hasOtherReal) evidence = 'aksi nyata terverifikasi';
    }
    return {
      id: criterion.id,
      status: evidence ? 'completed' : 'pending',
      evidence,
    };
  });
}

/**
 * Bangun laporan review yang bisa dibaca manusia.
 */
export function buildReviewReport({ verdict, findings = [], verifiedActions = 0, totalActions = 0 }: {
  verdict: ReviewVerdict;
  findings?: Finding[];
  verifiedActions?: number;
  totalActions?: number;
}): string {
  const lines: string[] = [];
  lines.push(`VERDICT: ${verdict}`);
  lines.push(`Aksi terverifikasi: ${verifiedActions}/${totalActions}`);

  const blockers = findings.filter(f => f.severity === 'BLOCKER');
  const warnings = findings.filter(f => f.severity === 'WARNING');
  const nits = findings.filter(f => f.severity === 'NIT');

  if (blockers.length) {
    lines.push('');
    lines.push('BLOCKER:');
    for (const f of blockers) lines.push(`  ✗ ${f.message}`);
  }
  if (warnings.length) {
    lines.push('');
    lines.push('WARNING:');
    for (const f of warnings) lines.push(`  ⚠ ${f.message}`);
  }
  if (nits.length) {
    lines.push('');
    lines.push('NIT:');
    for (const f of nits) lines.push(`  ℹ ${f.message}`);
  }
  if (findings.length === 0) {
    lines.push('');
    lines.push('Tidak ada temuan signifikan.');
  }

  return lines.join('\n');
}
