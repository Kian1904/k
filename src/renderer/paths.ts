// src/renderer/paths.ts — helper path lintas-OS (M72, WS-3).
//
// Termux bukan satu-satunya target: Linux, macOS, Windows juga. Path home
// di tiap OS beda (Termux/Linux: /home/user atau /data/data/...;
// Windows: C:\Users\user), jadi TIDAK boleh hardcode path Termux.
//
// Fungsi di sini: deteksi home dir, dan pendekin cwd ke "~" kalau di dalam
// home. Dipakai PulseLine + WarpBar (Shell).

import os from 'node:os';

/** Home directory user — fallback ke env var kalau os.homedir() gagal. */
export function osHomedir(): string {
  try {
    const h = os.homedir();
    if (h) return h;
  } catch { /* lanjut ke env */ }
  return process.env.HOME || process.env.USERPROFILE || '';
}

/**
 * Pendekkan path ke "~" kalau berada di dalam home dir.
 * Root "/" tetap "/" (bukan "~").
 */
export function shortenCwd(cwd?: string | null): string | null {
  if (!cwd) return null;
  if (cwd === '/' || /^[A-Za-z]:\\?$/.test(cwd)) return cwd;
  const home = osHomedir();
  if (!home) return cwd;
  if (cwd === home) return '~';
  if (cwd.startsWith(home + '/') || cwd.startsWith(home + '\\')) {
    return '~' + cwd.slice(home.length);
  }
  return cwd;
}
