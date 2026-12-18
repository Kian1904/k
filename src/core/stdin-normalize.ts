// src/core/stdin-normalize.ts — Normalisasi stdin untuk Termux/Android (M80k).
//
// Ink's parse-keypress cuma mengenali `\r` sebagai 'return'. Termux
// on-screen keyboard (dan banyak terminal Android) mengirim `\n` atau
// `\r\n`:
//   - `\n`   → ink parse jadi 'enter'  → `key.return` false → Enter ga fires
//   - `\r\n` → ink parse jadi string KOSONG → Enter ga fires sama sekali
//
// Efeknya di KIAN: `/model pick` + Enter ga jalan, prompt chat ga submit,
// user complainant "kenapa ga ada reaksi".
//
// Fix: sisipkan stream normalizer antara process.stdin dan app. Ink
// menerima opsi `stdin`, jadi kita kasih stream turunan yang sudah
// menormalkan newline → carriage return.

import { PassThrough, type Readable } from 'node:stream';

/**
 * Buat stream turunan dari process.stdin yang menormalkan newline.
 * Return { stream, cleanup }.
 */
export function createNormalizedStdin(
  source: NodeJS.ReadStream = process.stdin,
): { stream: Readable; cleanup: () => void } {
  const out = new PassThrough();
  let pendingCr = false;

  // Kalau '\r' berdiri sendiri, dia harus dikirim sebagai Enter. Kita
  // tunggu sebentar (30ms) untuk kemungkinan '\n' menyusul (CRLF = 1 Enter).
  // Kalau tidak ada yang menyusul, flush sendiri.
  let crTimer: NodeJS.Timeout | null = null;
  const flushPendingCr = () => {
    if (crTimer) { clearTimeout(crTimer); crTimer = null; }
    if (pendingCr) {
      pendingCr = false;
      out.write('\r');
    }
  };

  const onData = (chunk: Buffer | string) => {
    let s = typeof chunk === 'string' ? chunk : chunk.toString('utf8');

    if (crTimer) { clearTimeout(crTimer); crTimer = null; }

    // Kalau ada '\r' menggantung (kemungkinan disusul '\n'), tunggu dulu.
    if (pendingCr) {
      s = '\r' + s;
      pendingCr = false;
    }
    if (s.endsWith('\r')) {
      pendingCr = true;
      s = s.slice(0, -1);
    }

    // Normalisasi: CRLF dan LF → CR.
    s = s.replace(/\r\n/g, '\r').replace(/\n/g, '\r');

    if (s) out.write(s);

    if (pendingCr) {
      crTimer = setTimeout(flushPendingCr, 30);
      if (typeof crTimer.unref === 'function') crTimer.unref();
    }
  };

  const onEnd = () => {
    flushPendingCr();
    out.end();
  };

  source.on('data', onData);
  source.on('end', onEnd);
  source.on('error', onEnd);

  // Ink butuh stream input yg punya isTTY + setRawMode (raw mode = karakter
  // mentah, tanpa echo). PassThrough biasa ga punya itu → ink error
  // "Raw mode is not supported". Jadi kita warisi properti dari stdin asli
  // dan setRawMode diteruskan ke stream asli.
  const src = source as unknown as {
    isTTY?: boolean;
    setRawMode?: (b: boolean) => void;
    ref?: () => void;
    unref?: () => void;
  };
  Object.defineProperty(out, 'isTTY', {
    get: () => src.isTTY ?? false,
    configurable: true,
  });
  (out as unknown as { setRawMode: (b: boolean) => void }).setRawMode = (b: boolean) => {
    try { src.setRawMode?.(b); } catch { /* bukan TTY */ }
  };
  (out as unknown as { ref: () => void }).ref = () => { src.ref?.(); };
  (out as unknown as { unref: () => void }).unref = () => { src.unref?.(); };

  return {
    stream: out,
    cleanup() {
      source.off('data', onData);
      source.off('end', onEnd);
      source.off('error', onEnd);
    },
  };
}
