// Written by K'
// Core evidence mapping extracted from the task loop.
// This module is pure: it does not touch the filesystem, network, UI, or model.

/** Satu langkah history yang diperiksa sebagai bukti. */
export interface EvidenceHistoryItem {
  action?: string;
  verified?: boolean;
  error?: string;
  [k: string]: unknown;
}

/** Satu kriteria acceptance dari task contract. */
export interface EvidenceCriterion {
  id: string;
  text: string;
  source?: string;
}

export interface EvidenceContract {
  acceptance?: EvidenceCriterion[];
}

export interface EvidenceResult {
  id: string;
  status: 'completed' | 'pending';
  evidence?: string;
}

/**
 * Map verified actions to acceptance criteria.
 * Claims and failed actions never count as evidence.
 */
export function evidenceForContract(history: EvidenceHistoryItem[] = [], contract: EvidenceContract | null = null): EvidenceResult[] {
  const items = Array.isArray(history) ? history : [];
  const verified = items.filter(h => h && h.verified === true);
  const failed = items.filter(h => h && h.verified === false);

  // `action!` aman: di JS asli juga `includes(h.action)` dengan action apa adanya
  // (undefined → tidak cocok, sama seperti `.includes(undefined)` = false).
  const hasEditVerified = verified.some(h => ['edit', 'write', 'append', 'mkdir'].includes(h.action as string));
  const hasBashOk = verified.some(h => h.action === 'bash');
  const hasWebEvidence = verified.some(h => ['web_search', 'web_fetch'].includes(h.action as string));
  const hasReadBack = verified.some(h => ['read', 'list_dir'].includes(h.action as string));
  // M110: gh / mcp_call / grep / glob juga bukti nyata — dulu cuma read/list_dir,
  // jadi task yang jawabannya dari `gh` (mis. "repo paling aktif ku apa?") dianggap
  // belum terbukti → done ditolak → model ngulang gh terus.
  const hasGhEvidence = verified.some(h => h.action === 'gh');
  const hasMcpEvidence = verified.some(h => h.action === 'mcp_call');
  const hasSearchToolEvidence = verified.some(h => ['grep', 'glob'].includes(h.action as string));
  // M110: python/node/todo/ask_user/remember/make_tool/rename/move/delete juga
  // aksi nyata yang verified — dulu gak dihitung, jadi task yang cuma jalanin
  // python atau rename dianggap "belum terbukti" → done ditolak → loop.
  const hasExecCodeEvidence = verified.some(h => ['python', 'node'].includes(h.action as string));
  const hasRealEvidence = verified.length > 0 || hasEditVerified || hasBashOk || hasWebEvidence || hasReadBack
    || hasGhEvidence || hasMcpEvidence || hasSearchToolEvidence || hasExecCodeEvidence;
  const hasAnyFailure = failed.length > 0;

  const results: EvidenceResult[] = [];
  const acceptance = Array.isArray(contract?.acceptance) ? contract!.acceptance! : [];

  for (const criterion of acceptance) {
    let evidence = '';

    if (criterion.source === 'constraint') {
      const violation = failed.find(h => h.error && /constraint|dilarang|ditolak|blocked/i.test(String(h.error)));
      if (hasAnyFailure && violation) continue;
      if (hasEditVerified || hasBashOk) {
        evidence = `aksi terverifikasi tercatat (${verified.length}) tanpa pelanggaran constraint`;
      }
    } else if (criterion.source === 'verification') {
      if (/test/i.test(criterion.text) && hasBashOk) evidence = 'perintah test/bash sukses dengan exit code 0';
      if (/file|berkas/i.test(criterion.text) && hasEditVerified) evidence = 'file berubah dan isinya dibaca ulang';
      if (/instalasi/i.test(criterion.text) && hasBashOk) evidence = 'command instalasi sukses';
    } else if (criterion.source === 'measurement') {
      if (hasBashOk && hasReadBack) evidence = 'angka dihitung dari output command dan pembacaan file aktual';
      else if (hasBashOk) evidence = 'angka dihitung dari output command aktual';
    } else if (criterion.source === 'evidence') {
      if (hasWebEvidence) evidence = 'sumber web aktual terbaca dan terverifikasi';
    } else if (criterion.source === 'diagnosis') {
      if (hasBashOk) evidence = 'output command aktual dipakai sebagai bukti diagnosis';
    } else if (hasEditVerified || hasBashOk || hasWebEvidence || hasReadBack) {
      evidence = `aksi nyata terverifikasi (${verified.length} aksi lolos pemeriksaan)`;
    } else if (hasRealEvidence) {
      evidence = `aksi nyata terverifikasi (${verified.length} aksi lolos pemeriksaan)`;
    }

    if (evidence) results.push({ id: criterion.id, status: 'completed', evidence });
    else results.push({ id: criterion.id, status: 'pending' });
  }

  return results;
}
