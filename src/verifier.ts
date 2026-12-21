// M24: bukti post-action dan gerbang penyelesaian.
// Verifier ini pure: runner yang membaca file/menjalankan command,
// lalu mengirim hasil aktual ke sini. Klaim model bukan bukti.

/**
 * Hasil verifikasi. `reason` SELALU ada (dipakai buat pesan ke model/UI),
 * `ok` menentukan lolos/tidak.
 */
export interface VerifyResult {
  ok: boolean;
  reason: string;
}

/**
 * Input verifikasi. Sengaja longgar: runner mengirim bentuk berbeda per aksi
 * (edit punya actualContent/expectedContent, bash punya result, dst), dan
 * verifier ini TIDAK boleh memaksa satu bentuk. Field yang tidak relevan
 * dibiarkan `undefined` — perilaku JS lama dipertahankan.
 */
export interface VerifyInput {
  action?: string;
  target?: string;
  // `actualContent` bisa boolean: jalur `mkdir` di run-task mengirim hasil
  // `fs.statSync(...).isDirectory()` dan `fs.existsSync(...)`. Runtime JS
  // men-`String()` nilainya, jadi tipe di sini mengikuti kenyataan itu.
  actualContent?: string | boolean | null;
  expectedContent?: string | boolean | null;
  result?: { ok?: boolean; code?: number | string | null };
  text?: string;
  results?: unknown[];
  ok?: boolean;
  error?: string;
  [k: string]: unknown;
}

export function verifyAction(input: VerifyInput = {}): VerifyResult {
  const action = input.action;
  if (action === 'edit') {
    if (input.actualContent === null || input.actualContent === undefined) {
      return { ok: false, reason: `target ${input.target || '(unknown)'} tidak ada setelah edit` };
    }
    if (String(input.actualContent) !== String(input.expectedContent ?? '')) {
      return { ok: false, reason: `isi ${input.target || '(unknown)'} berbeda dari yang diminta` };
    }
    return { ok: true, reason: 'isi file cocok setelah edit' };
  }
  if (action === 'bash') {
    const result = input.result || {};
    if (result.ok === true && Number(result.code) === 0) return { ok: true, reason: 'exit code 0' };
    return { ok: false, reason: `command gagal (exit ${result.code ?? 'unknown'})` };
  }
  if (action === 'web_fetch') {
    if (typeof input.text === 'string' && input.text.trim().length > 0) return { ok: true, reason: 'isi halaman terbaca' };
    return { ok: false, reason: 'isi halaman kosong atau tidak terbaca' };
  }
  if (action === 'web_search') {
    if (Array.isArray(input.results) && input.results.length > 0) return { ok: true, reason: 'hasil search tersedia' };
    return { ok: false, reason: 'search tidak menghasilkan sumber' };
  }
  if (action === 'read' || action === 'list_dir') {
    return input.ok === false ? { ok: false, reason: input.error || 'aksi baca gagal' } : { ok: true, reason: 'aksi baca berhasil' };
  }
  // Aksi yang memang hanya menghasilkan keputusan/status dicatat, tapi tidak
  // mengklaim verifikasi file/command yang tidak dijalankan.
  return { ok: input.ok !== false, reason: input.ok === false ? (input.error || 'aksi gagal') : 'aksi selesai' };
}

/**
 * Satu langkah history. `verified` false = aksi ini gagal verifikasi.
 * `action`/`error` dipakai buat menyusun pesan penolakan.
 */
export interface HistoryEntry {
  action?: string;
  verified?: boolean;
  error?: string;
  [k: string]: unknown;
}

export function verifyCompletion(history: HistoryEntry[] = [], summary?: string): VerifyResult {
  if (typeof summary !== 'string' || !summary.trim()) return { ok: false, reason: 'summary kosong' };
  // M107: kegagalan yang udah terpulihkan (ada aksi verified setelahnya dengan
  // target/action sama) ga boleh nge-block selamanya.
  const items = Array.isArray(history) ? history : [];
  let failed: HistoryEntry | undefined;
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
    if (!recovered) { failed = item; break; }
  }
  if (failed) return { ok: false, reason: `aksi ${failed.action || 'unknown'} belum terverifikasi: ${failed.error || 'hasil gagal'}` };
  return { ok: true, reason: 'summary ada dan semua aksi yang diverifikasi lolos' };
}
