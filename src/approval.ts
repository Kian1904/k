// src/approval.ts — Aturan approval/destruktif yang DIPAKAI BERSAMA
// oleh REPL terminal dan bot Telegram, biar perilakunya identik.
//
// Dipindah dari repl.js (M17) supaya jalur Telegram gak duplikat regex
// dan gak beda perilaku sama sekali kalau aturannya nanti berubah.
//
// Written by K'

export const ALWAYS_ASK_PATTERNS: readonly RegExp[] = [
  /\brm\b/, /\bsudo\b/, /\bchmod\b/, /\bdd\b/,
  /\bnpm\s+uninstall\b/, /\bpkg\s+uninstall\b/, /\bkill\b/
];

/**
 * True kalau command shell ini WAJIB ditanya tiap kali (gak boleh
 * auto-approved lewat "allow for session").
 */
export function isDangerous(command: string): boolean {
  return ALWAYS_ASK_PATTERNS.some(p => p.test(command));
}
