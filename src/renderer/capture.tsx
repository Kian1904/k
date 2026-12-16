/**
 * capture.tsx — render TUI ke string (bukan terminal), buat debugging.
 *
 * Kenapa ini ada: TUI itu interaktif, dan gak bisa di-"lihat" dari luar. Kalau
 * ada bug visual, siklus debug jadi "user jelasin pakai kata → tebakan → fix".
 * Modul ini bikin TUI bisa di-render ke teks yang bisa di-copy-paste.
 *
 * Cara kerja: ink `render()` menerima `stdout` custom. Kita kasih Writable yang
 * menangkap semua output jadi string, bukan ke terminal.
 *
 * Dipakai lewat: `K_UI=capture` (lihat repl.js) atau langsung dari test.
 */
import { Writable } from 'node:stream';
import React from 'react';
import { render as inkRender } from 'ink';

export interface CaptureResult {
  /** Teks hasil render (ANSI sudah dibersihkan kalau stripAnsi=true). */
  text: string;
  /** Teks mentah (dengan ANSI escape codes). */
  raw: string;
  /** Lepas instance ink (biar proses bisa exit). */
  unmount(): void;
}

/** Buang ANSI escape codes biar teks bisa dibaca/di-copy. */
export function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return String(s).replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

/**
 * Render satu element ink ke string.
 *
 * @param node element React
 * @param opts.width lebar terminal virtual (default 80)
 * @param opts.height tinggi (default 24)
 * @param opts.strip buang ANSI (default true)
 * @param opts.waitMs tunggu sekian ms biar efek/useEffect selesai (default 50)
 */
export async function captureRender(
  node: React.ReactElement,
  opts: { width?: number; height?: number; strip?: boolean; waitMs?: number; inkOptions?: Record<string, unknown> } = {},
): Promise<CaptureResult> {
  const { width = 80, height = 24, strip = true, waitMs = 50 } = opts;

  let raw = '';
  const sink = new Writable({
    write(chunk, _enc, cb) {
      raw += chunk.toString();
      cb();
    },
  });
  // ink baca kolom/baris dari stream — kasih nilai biar layout stabil.
  (sink as any).columns = width;
  (sink as any).rows = height;
  (sink as any).isTTY = true;

  // M72 (WS-3): debug:true — di mode CI, ink cuma nulis frame terakhir
  // (path "isInCi" di ink/build/ink.js), dan erase-escape ga di-handle CI.
  // debug:true bikin ink nulis full static output setiap frame → cocok untuk
  // capture di CI maupun lokal. Override lewat opts.inkOptions kalau perlu.
  const instance = inkRender(node, {
    stdout: sink as any,
    patchConsole: false,
    debug: true,
    ...opts.inkOptions,
  });

  // Tunggu render + efek selesai.
  await new Promise((r) => setTimeout(r, waitMs));

  const result: CaptureResult = {
    raw,
    text: strip ? stripAnsi(raw) : raw,
    unmount() {
      try { instance.unmount(); } catch { /* ignore */ }
    },
  };
  return result;
}

/**
 * Render + langsung unmount, balikin teks. Helper buat test.
 */
export async function captureText(
  node: React.ReactElement,
  opts: { width?: number; height?: number; waitMs?: number; inkOptions?: Record<string, unknown> } = {},
): Promise<string> {
  const r = await captureRender(node, opts);
  r.unmount();
  return r.text;
}

/**
 * Sinkron wrapper buat test — dijalankan lewat async test runner,
 * tapi test bisa manggil ini dengan await. (nama singkat, alias captureText)
 */
export const renderToString = captureText;
