// src/core/execution/code.ts — eksekusi kode terstruktur (M71, WS-4 T1).
//
// Action `python` / `node`: agent menulis kode, sistem menjalankan via stdin
// (`python3 -` / `node -`), stdout jadi HASIL step.
//
// Kontrak:
//  - Timeout default 30s (bukan 180s kayak bash) — kode agent shouldn’t ngehang.
//  - Output di-clamp (batas kirim ke LLM) + maxBuffer protects process.
//  - Runtime di-RESOLVE saat eksekusi (cari di PATH), bukan hardcode —
//    device user bisa punya python di venv, atau ga punya sama sekali.
//  - Runtime ga ada → hasil error yang JELAS ("runtime tidak ditemukan"),
//    bukan crash enigmatic.
//
// Written by K'

import { spawn } from 'node:child_process';
import { readEnv } from '../../env.js';

export type CodeLang = 'python' | 'node';

export interface CodeResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number | string;
  truncated: boolean;
  timedOut: boolean;
  /** true kalau runtime-nya ga ketemu di PATH. */
  missingRuntime: boolean;
  /** runtime yang benar-benar dipakai (mis. /usr/bin/python3). */
  runtime: string | null;
}

/** Timeout eksekusi kode (ms). Default 30s — cukup buat komputasi normal. */
function codeTimeoutMs(): number {
  return Number(readEnv('CODE_TIMEOUT_MS')) || 30_000;
}

/** Batas output yang dikirim balik ke LLM. */
function codeSendLimit(): number {
  return Number(readEnv('CODE_SEND_LIMIT')) || 20_000;
}

/** Batas buffer proses anak (16MB, sama kayak bash). */
function codeMaxBuffer(): number {
  return Number(readEnv('CODE_MAXBUFFER')) || 16 * 1024 * 1024;
}

/**
 * Cari executable runtime. Urutan:
 *  1. env override (K_CODE_PYTHON / K_CODE_NODE) — buat device yang punya
 *     python di venv atau path aneh.
 *  2. nama standar di PATH: python3 / python / node.
 *  3. fallback system path Termux (dipakai kalau PATH user sempit).
 *
 * Cek existence pakai fs.access X_OK — bukan `which` (buang subprocess).
 *
 * M72 (WS-3):existensi ≠ bisa jalan. Di Windows, `python3` bisa jadi Microsoft
 * Store alias stub (ada di PATH tapi nge-launch Store, bukan interpreter).
 * Jadi kandidat di-PROBE (`--version`) dan yang pertama benar-benar jalan
 * dipakai. Probe di-cache supaya ga repeat.
 */
const runtimeCache = new Map<string, string | null>();

async function probeWorks(file: string): Promise<boolean> {
  try {
    const { spawn } = await import('node:child_process');
    return await new Promise<boolean>((resolve) => {
      const child = spawn(file, ['--version'], { stdio: 'ignore' });
      const timer = setTimeout(() => {
        child.kill();
        resolve(false);
      }, 4000);
      child.on('error', () => { clearTimeout(timer); resolve(false); });
      child.on('close', (code) => { clearTimeout(timer); resolve(code === 0); });
    });
  } catch {
    return false;
  }
}

async function resolveRuntime(lang: CodeLang): Promise<string | null> {
  const cached = runtimeCache.get(lang);
  if (cached !== undefined) return cached;

  const fs = await import('node:fs/promises');
  const override = lang === 'python'
    ? readEnv('CODE_PYTHON')
    : readEnv('CODE_NODE');
  const candidates: string[] = [];
  if (override) candidates.push(override);
  if (lang === 'python') {
    candidates.push('/usr/bin/python3', 'python3', 'python');
    // Termux system python (bukan venv user) — path absolut biar pasti
    candidates.push('/data/data/com.termux/files/usr/bin/python3');
  } else {
    candidates.push('/usr/bin/node', 'node');
    candidates.push('/data/data/com.termux/files/usr/bin/node');
  }
  for (const c of candidates) {
    if (!c) continue;
    const resolved = c.includes('/')
      ? (await exists(c) ? c : null)
      : await lookupInPath(c);
    if (!resolved) continue;
    // Probe: pastikan runtime beneran bisa jalan (Windows Store stub gagal).
    if (await probeWorks(resolved)) {
      runtimeCache.set(lang, resolved);
      return resolved;
    }
  }
  runtimeCache.set(lang, null);
  return null;
}

async function exists(p: string): Promise<boolean> {
  try {
    const fs = await import('node:fs/promises');
    await fs.access(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Cari nama binary di PATH (cross-platform). */
async function lookupInPath(name: string): Promise<string | null> {
  const pathEnv = process.env.PATH ?? '';
  const sep = process.platform === 'win32' ? ';' : ':';
  const exts =
    process.platform === 'win32'
      ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
      : [''];
  for (const dir of pathEnv.split(sep)) {
    if (!dir) continue;
    for (const ext of exts) {
      const full = `${dir}/${name}${ext}`;
      if (await exists(full)) return full;
    }
  }
  return null;
}

export interface ExecuteCodeDeps {
  /** Test injection: ganti resolver runtime. */
  resolve?: (lang: CodeLang) => Promise<string | null>;
  /** Test injection: ganti eksekutor. */
  run?: (file: string, source: string, timeoutMs: number, maxBuffer: number) => Promise<{ stdout: string; stderr: string; code: number }>;
}

export async function executeCode(
  lang: CodeLang,
  source: string,
  deps: ExecuteCodeDeps = {},
): Promise<CodeResult> {
  const resolve = deps.resolve ?? resolveRuntime;
  const runtime = await resolve(lang);

  if (!runtime) {
    const label = lang === 'python' ? 'python3' : 'node';
    return {
      ok: false,
      stdout: '',
      stderr: `Runtime "${label}" tidak ditemukan di PATH device ini. `
        + `Agent tidak bisa jalankan kode ${lang} di environment ini — `
        + `pakai action bash sebagai gantinya, atau install runtime-nya.`,
      code: 127,
      truncated: false,
      timedOut: false,
      missingRuntime: true,
      runtime: null,
    };
  }

  const timeout = codeTimeoutMs();
  const maxBuf = codeMaxBuffer();
  const limit = codeSendLimit();
  const args = lang === 'python' ? ['-'] : ['-'];

  const run = deps.run ?? (async (file, src, tMs, buf) => {
    // spawn (bukan execFile) — kita butuh nulis kode ke stdin.
    return await new Promise<{ stdout: string; stderr: string; code: number }>((resolve, reject) => {
      const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let killedByTimeout = false;

      const timer = setTimeout(() => {
        killedByTimeout = true;
        child.kill('SIGTERM');
      }, tMs);

      child.stdout.on('data', (d) => {
        stdout += d.toString();
        if (stdout.length > buf) { child.kill('SIGTERM'); }
      });
      child.stderr.on('data', (d) => { stderr += d.toString(); });
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (killedByTimeout) {
          reject(Object.assign(new Error('timeout'), { killed: true, signal: 'SIGTERM', stdout, stderr }));
          return;
        }
        resolve({ stdout, stderr, code: code ?? 0 });
      });

      // Tulis kode ke stdin lalu tutup — runtime baca sampai EOF.
      child.stdin.on('error', () => { /* runtime mungkin menutup duluan */ });
      child.stdin.end(src, 'utf8');
    });
  });

  try {
    const { stdout, stderr, code } = await run(runtime, source, timeout, maxBuf);
    const outText = clamp(stdout, limit);
    const errText = clamp(stderr, limit);
    return {
      ok: code === 0,
      stdout: outText.text,
      stderr: errText.text,
      code,
      truncated: outText.cut || errText.cut,
      timedOut: false,
      missingRuntime: false,
      runtime,
    };
  } catch (e) {
    const err = e as { stdout?: unknown; stderr?: unknown; code?: unknown; killed?: boolean; signal?: string; message?: string };
    const isTimeout = err.killed === true || err.signal === 'SIGTERM';
    let errText = (err.stderr ?? '').toString().trim();
    if (isTimeout && !errText) {
      errText = `Eksekusi ${lang} kehabisan waktu setelah ${Math.round(timeout / 1000)}s dan dihentikan.`;
    } else if (!errText && err.message) {
      errText = err.message;
    }
    const outText = clamp((err.stdout ?? '').toString(), limit);
    const errClamped = clamp(errText, limit);
    return {
      ok: false,
      stdout: outText.text,
      stderr: errClamped.text,
      code: typeof err.code === 'number' ? err.code : 1,
      truncated: outText.cut || errClamped.cut,
      timedOut: isTimeout,
      missingRuntime: false,
      runtime,
    };
  }
}

function clamp(text: unknown, limit: number): { text: string; cut: boolean } {
  const s = String(text ?? '');
  if (s.length <= limit) return { text: s, cut: false };
  return { text: s.slice(0, limit) + `\n… [dipotong, total ${s.length} karakter]`, cut: true };
}
