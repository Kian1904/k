// src/core/go-bridge.ts — koneksi persistent ke binary Go (core-go/bin/kian-fs).
//
// Kenapa persistent: spawn proses per-request makan ~22ms di Termux — lebih
// mahal dari kerjaan itu sendiri. Dengan satu proses yang hidup dan bicara
// JSON-line, overhead-nya hilang (diff 2500 baris: 45ms → 7.4ms).
//
// Protokol: satu request JSON per baris di stdin, satu response JSON per baris
// di stdout. Request dikirim berurutan; response dipasangkan FIFO.
//
// PENTING (terukur 2026-11-15): biaya bridge linear terhadap UKURAN PAYLOAD
// (~0.4 µs/byte), bukan terhadap beratnya komputasi. Jadi delegasi ke Go hanya
// menang kalau payload yang dikirim kecil (mis. daftar path — lihat indexutil).
// Modul yang mengirim data besar (compaction, memory-retrieval) KALAH.
//
// Kalau binary tidak ada / mati, semua pemanggil fallback ke implementasi JS.

import fs from 'fs';
import path from 'path';
import { spawn, type ChildProcess } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GO_BIN = path.resolve(__dirname, '..', '..', 'core-go', 'bin', 'kian-fs');

/** Request ke Go: minimal `op`, sisanya bebas per operasi. */
export interface GoRequest {
  op: string;
  [k: string]: unknown;
}

/**
 * Response dari Go.
 *
 * Sukses → `{ ok: true, result }`. Gagal → `{ ok: false, error }`.
 * `result` sengaja `T` generik: tiap op punya bentuk berbeda, dan pemanggil
 * yang tahu bentuknya (via `callGo<T>`).
 *
 * `found` hanya dikirim beberapa op (mis. loadAgentMd).
 */
export type GoResponse<T = unknown> =
  | { ok: true; result: T; found?: boolean }
  | { ok: false; error: string; result?: undefined; found?: undefined };

export interface GoBridgeStatus {
  available: boolean;
  bin: string;
  pid: number | null;
}

type Resolver = (value: GoResponse<never>) => void;

let child: ChildProcess | null = null;
let buf = '';
let pending: Resolver[] = [];
let available: boolean | null = null; // null = belum dicek
let disabled = false; // true kalau pernah gagal fatal → jangan coba lagi

function binExists(): boolean {
  try {
    fs.accessSync(GO_BIN, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Ref/unref proses + stream-nya. Dipakai buat kontrol event loop Node. */
function setRef(on: boolean): void {
  if (!child) return;
  const fn = on ? 'ref' : 'unref';
  try {
    // ChildProcess & stream keduanya punya ref/unref di runtime; tipenya
    // di-cast karena union stream-nya tidak mengekspos keduanya.
    (child as unknown as Record<string, () => void>)[fn]();
  } catch { /* ignore */ }
  for (const s of [child.stdin, child.stdout, child.stderr]) {
    if (s && typeof (s as unknown as Record<string, unknown>)[fn] === 'function') {
      try { (s as unknown as Record<string, () => void>)[fn](); } catch { /* ignore */ }
    }
  }
}

function ensureChild(): ChildProcess | null {
  if (disabled) return null;
  if (child && !child.killed) return child;
  if (!binExists()) {
    available = false;
    return null;
  }

  child = spawn(GO_BIN, [], {
    env: { ...process.env, KIAN_WORKSPACE: process.env.KIAN_WORKSPACE || process.cwd() },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  // Ref/unref dinamis: saat ada request pending, proses HARUS menahan event loop
  // (biar Node tidak exit sebelum promise selesai). Saat idle, unref supaya
  // `node` bisa keluar bersih tanpa menggantung.
  setRef(false);

  child.stdout!.on('data', (d: Buffer) => {
    buf += d;
    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (!line.trim()) continue;
      const resolve = pending.shift();
      if (!resolve) continue;
      if (pending.length === 0) setRef(false); // idle lagi → biarkan Node exit
      try {
        const parsed = JSON.parse(line) as { ok: boolean; result?: unknown; found?: boolean; error?: string };
        resolve(
          parsed.ok
            ? ({ ok: true, result: parsed.result, found: parsed.found } as GoResponse<never>)
            : ({ ok: false, error: parsed.error ?? 'go bridge: error tidak diketahui' } as GoResponse<never>),
        );
      } catch (e) {
        resolve({ ok: false, error: `JSON invalid: ${(e as Error).message}` });
      }
    }
  });

  child.on('error', () => {
    disabled = true;
    available = false;
    const p = pending;
    pending = [];
    for (const r of p) r({ ok: false, error: 'go bridge: spawn error' });
  });

  child.on('close', () => {
    child = null;
    const p = pending;
    pending = [];
    for (const r of p) r({ ok: false, error: 'go bridge: proses mati' });
  });

  available = true;
  return child;
}

/**
 * Kirim satu request ke Go. Return { ok, result } — tidak pernah throw.
 *
 * @example
 *   const res = await callGo<{ symbols: Symbol[] }>({ op: 'buildIndex', files });
 *   if (res.ok) use(res.result.symbols);
 */
export function callGo<T = unknown>(req: GoRequest): Promise<GoResponse<T>> {
  const c = ensureChild();
  if (!c) return Promise.resolve({ ok: false, error: 'go bridge tidak tersedia' });
  return new Promise<GoResponse<T>>((resolve) => {
    pending.push(resolve as Resolver);
    setRef(true); // tahan event loop selama ada request
    try {
      c.stdin!.write(JSON.stringify(req) + '\n');
    } catch (e) {
      pending.pop();
      if (pending.length === 0) setRef(false);
      resolve({ ok: false, error: `write gagal: ${(e as Error).message}` });
    }
  });
}

/** Apakah bridge Go tersedia (binary ada & belum di-disable). */
export function goAvailable(): boolean {
  if (disabled) return false;
  if (available === null) ensureChild();
  return available === true;
}

/** Tutup proses Go (buat shutdown bersih / test). */
export function closeGo(): void {
  if (child) {
    try { child.stdin!.end(); } catch { /* ignore */ }
    try { child.kill(); } catch { /* ignore */ }
    child = null;
  }
  pending = [];
  buf = '';
}

/** Info diagnosa. */
export function goBridgeStatus(): GoBridgeStatus {
  return { available: goAvailable(), bin: GO_BIN, pid: child ? child.pid ?? null : null };
}
