// Written by K'
/** Format read/list results for the execution layer. */

/**
 * Hasil baca file dari `readFileRange` (utils/fs).
 *
 * Hanya field yang benar-benar dibaca modul ini yang dinyatakan. Bentuk
 * lengkapnya milik utils/fs.js — kalau berubah di sana, ini yang ditinjau.
 */
export interface ReadResult {
  ok?: boolean;
  content?: string;
  start?: number;
  end?: number;
  totalLines?: number;
}

export function formatReadResult(target: string, result: ReadResult = {}): { label: string; content: string } {
  const label = result.ok && result.totalLines! > (result.end! - result.start! + 1)
    ? `${target} (baris ${result.start}-${result.end} dari ${result.totalLines})`
    : target;
  return { label, content: result.content ?? '' };
}

export function normalizeListTarget(target?: string): string {
  return (target || '.').trim();
}
