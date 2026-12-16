// Written by K'
// src/bash.ts — Eksekusi shell command dengan guard output.
//
// maxBuffer: default Node itu 1MB. Command yang outputnya lebih dari itu
// BAKAL gagal dengan ERR_CHILD_PROCESS_STDIO_MAXBUFFER — dan errornya cryptic,
// agent gak tau kenapa. Contoh nyata: `cat` file besar, `find /`, `npm ls`.
// Dinaikin ke 16MB.
//
// TERPOTONG DI DUA TITIK (bug yang ketangkep test 2026-10-20):
//   1. Jalur GAGAL — err.stdout bisa >SEND_LIMIT.
//   2. Jalur SUKSES — ini yang kelewat! `head -c 2000000 /dev/zero` sukses
//      dengan stdout 2MB utuh dan langsung dikirim ke LLM. Bikin context
//      jebol dan tagihan token meledak. Sekarang dua-duanya dipotong.

import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import { readEnv } from './env.js';
import { getWorkspaceRoot } from './core/workspace.ts';

const execAsync = promisify(exec);

/**
 * Hasil eksekusi command.
 *
 * Bentuknya beda antara sukses dan gagal — `buffered`/`timedOut` hanya bermakna
 * saat `ok:false`. Field ini sengaja TIDAK digabung biar pemanggil gak salah
 * baca (lihat catatan di komentar atas: misdiagnosis maxBuffer itu mahal).
 */
export interface CommandSuccess {
  ok: true;
  stdout: string;
  stderr: string;
  code: number;
  truncated: boolean;
  buffered?: undefined;
  timedOut?: undefined;
}

export interface CommandFailure {
  ok: false;
  stdout: string;
  stderr: string;
  code: number | string;
  truncated: boolean;
  /** true kalau kegagalan karena output melebihi maxBuffer (bukan command-nya rusak). */
  buffered: boolean;
  timedOut: boolean;
}

export type CommandResult = CommandSuccess | CommandFailure;

/**
 * Batas waktu command. Dibaca PER-PANGGILAN (bukan const waktu import) supaya
 * bisa di-override di test dan di sesi panjang.
 * Default 180s — 60s kekecengan buat install/build di HP.
 *
 * Catatan: `readEnv` otomatis menambah prefix `K_`, jadi ini = `K_BASH_TIMEOUT_MS`.
 */
function timeoutMs(): number {
  return Number(readEnv('BASH_TIMEOUT_MS')) || 180_000;
}

/** Batas buffer anak proses. 1MB default Node terlalu kecil. */
function maxBuffer(): number {
  return Number(readEnv('BASH_MAXBUFFER')) || 16 * 1024 * 1024;
}

/** Kalau output masih kelewat, potong manual segini buat dikirim ke LLM. */
function sendLimit(): number {
  return Number(readEnv('BASH_SEND_LIMIT')) || 20_000;
}

/**
 * Shell untuk eksekusi command, per-platform (M72, WS-3).
 *
 * Linux/macOS/Termux: /bin/sh (default, dan env override K_BASH_SHELL).
 * Windows: cari Git Bash (umum ada di runner & dev machine), fallback cmd.exe.
 * Return undefined = pakai default Node.
 */
function shellForPlatform(): string | undefined {
  const override = readEnv('BASH_SHELL');
  if (override) return override;
  if (process.platform !== 'win32') return undefined;
  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch { /* next */ }
  }
  return undefined; // cmd.exe (default Node) — Command Prompt limited
}

/**
 * Potong teks kalau kelewat batas, plus penanda eksplisit.
 */
function clamp(text: unknown, limit: number, label: string): { text: string; cut: boolean } {
  const s = String(text ?? '');
  if (s.length <= limit) return { text: s, cut: false };
  return {
    text: `${s.slice(0, limit)}\n[...TRUNCATED ${label}: total ${s.length} char, dikirim ${limit}]`,
    cut: true,
  };
}

/** Error dari child_process.exec — bentuknya longgar, jadi dideklarasikan apa adanya. */
interface ExecError {
  code?: string | number;
  killed?: boolean;
  signal?: string;
  stdout?: Buffer | string;
  stderr?: Buffer | string;
  message?: string;
}

export async function runCommand(command: string, { cwd = getWorkspaceRoot() }: { cwd?: string } = {}): Promise<CommandResult> {
  const tMs = timeoutMs();
  const tBuf = maxBuffer();
  const limit = sendLimit();

  try {
    const { stdout, stderr } = await execAsync(command, {
      timeout: tMs,
      maxBuffer: tBuf,
      cwd,
      // M72 (WS-3): shell per-platform. Tanpa ini, Windows default-nya cmd.exe
      // dan command bash-style (ls -la, grep, &&) gagal diam-diam. Di Windows
      // Cari Git Bash dulu (ada di runner & di dev machine biasanya), fallback
      // ke cmd.exe kalau ga ketemu.
      shell: shellForPlatform(),
    });

    const out = clamp(stdout.trim(), limit, 'stdout');
    const err = clamp(stderr.trim(), limit, 'stderr');

    return {
      ok: true,
      stdout: out.text,
      stderr: err.text,
      code: 0,
      truncated: out.cut || err.cut,
    };
  } catch (e) {
    const err = e as ExecError;
    const isBufferOverflow = err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
    const isTimeout = err.killed === true || err.signal === 'SIGTERM';

    let errText = (err.stderr || '').toString().trim();

    // Kalau kelewat buffer, err.message-nya panjang dan gak informatif.
    // Ganti jadi keterangan yang agent bisa pahami.
    if (isBufferOverflow) {
      if (!errText) {
        errText = `Output command melebihi ${Math.round(tBuf / 1024 / 1024)}MB dan dipotong. `
          + `Command kemungkinan sukses, tapi outputnya kegedean — pakai pipe (| head -n 100, | grep, | wc -l) buat mempersempit.`;
      }
    } else if (isTimeout) {
      if (!errText) {
        errText = `Command kehabisan waktu setelah ${Math.round(tMs / 1000)}s dan dihentikan.`;
      }
    } else if (!errText && err.message) {
      errText = err.message;
    }

    const out = clamp((err.stdout || '').toString().trim(), limit, 'stdout');
    const errClamped = clamp(errText, limit, 'stderr');

    return {
      ok: false,
      stdout: out.text,
      stderr: errClamped.text,
      code: err.code ?? 1,
      truncated: out.cut || errClamped.cut,
      buffered: isBufferOverflow,
      timedOut: isTimeout,
    };
  }
}
