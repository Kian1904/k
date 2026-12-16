// src/core/memory-paths.ts — Vault vs local + redaksi secret (M74, WS-1).
//
// DESAIN (SPEC v0.2 → WS-1 FINAL):
//  - VAULT = folder di dalam Obsidian user (`~/storage/shared/hermes/kian-memory/`)
//    berisi note yang AMAN: keputusan, pelajaran, referensi. Portable, bisa
//    dibaca user, bisa di-edit manual.
//  - LOCAL = `~/.kian_data/memory/` — note yang contains secret. TIDAK PERNAH
//    masuk shared vault (shared storage = bisa dibaca app lain).
//  - REDAKSI: sebelum note masuk vault, kontennya disapu. Kalau ada secret
//    (API key, token, password), note TIDAK ditulis ke vault sama sekali
//    (cuma lokal) — bukan "sensor sebagian", tapi "jangan bocorin".
//
// Path vault dikonfigurasi di config.yaml:
//   memory:
//     vault_path: ~/storage/shared/hermes/kian-memory/
//
// Written by K'

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRoutingConfig } from '../config-store.ts';

/** Data privat (rahasia, index db). */
export function localDataDir(): string {
  const home = process.env.HOME || os.homedir();
  return path.join(home, '.kian_data');
}

/** Folder note privat (rahasia). */
export function localNotesDir(): string {
  return path.join(localDataDir(), 'memory');
}

/**
 * Folder note di vault Obsidian — dari config.yaml (`memory.vault_path`).
 * Return null kalau ga diset (mode lokal-only).
 */
export function vaultNotesDir(): string | null {
  // Env override duluan (K_MEMORY_VAULT) — dipakai test biar TIDAK nulis ke
  // vault user asli, dan buat user yang mau arahkan vault lain.
  const envVault = process.env.K_MEMORY_VAULT;
  if (envVault && envVault.trim()) return path.resolve(expandHome(envVault.trim()));
  const cfg = readRoutingConfig();
  const raw = (cfg?.raw?.memory as Record<string, unknown> | undefined)?.vault_path;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  return path.resolve(expandHome(raw));
}

/** Expand ~ ke home dir. */
function expandHome(p: string): string {
  if (!p.startsWith('~')) return p;
  return path.join(process.env.HOME || os.homedir(), p.slice(1).replace(/^[\\/]/, ''));
}

/** Pastiin folder ada (kalau parent-nya bukan shared storage, tetep boleh). */
export function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ── Deteksi secret ────────────────────────────────────────────────────────────

/**
 * Pola yang sering jadi secret. Sengaja KONSERVATIF: kalau false positive,
 * note cuma jadi lokal (user masih bisa akses lewat /memory), bukan hilang.
 */
const SECRET_PATTERNS: RegExp[] = [
  // API key umum: ghp_, gho_, ghu_, github_pat_, sk-, sk-ant-, xai-, hf_
  /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
  /\bxai-[A-Za-z0-9]{20,}\b/g,
  /\bhf_[A-Za-z0-9]{20,}\b/g,
  /\bibk_[A-Za-z0-9]{20,}\b/g,
  /\bsm_[A-Za-z0-9]{20,}\b/g,
  // JWT
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  // key/value eksplisit
  /\b(api[_-]?key|secret|password|passwd|token|private[_-]?key|credential)s?\s*[:=]\s*["']?[^\s"',]{12,}/gi,
  // private key block
  /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g,
  // bearer token
  /\bBearer\s+[A-Za-z0-9._-]{20,}/gi,
  // URL dengan kredensial
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:]+:[^\s/@]+@/gi,
];

export interface RedactionResult {
  /** true kalau konten mengandung secret. */
  hasSecret: boolean;
  /** Temuan (masked) buat log — ga pernah nampilin secret utuh. */
  findings: string[];
}

/** Deteksi secret di konten. */
export function detectSecrets(content: string): RedactionResult {
  const findings: string[] = [];
  for (const re of SECRET_PATTERNS) {
    const matches = content.match(new RegExp(re.source, re.flags));
    if (matches && matches.length > 0) {
      for (const m of matches.slice(0, 5)) findings.push(mask(m));
    }
  }
  return { hasSecret: findings.length > 0, findings };
}

/** Masker nilai secret (buat log/display). */
export function mask(value: string): string {
  const v = value.trim();
  if (v.length <= 8) return '***';
  return `${v.slice(0, 4)}…${v.slice(-2)} (${v.length} chars)`;
}

/**
 * Sensor konten: ganti secret dengan placeholder. Dipakai kalau note mau
 * tetap masuk vault TAPI secret-nya diganti. Default: JANGAN masuk vault.
 */
export function redact(content: string): { text: string; redacted: boolean } {
  let out = content;
  let hit = false;
  for (const re of SECRET_PATTERNS) {
    if (re.test(out)) {
      hit = true;
      out = out.replace(new RegExp(re.source, re.flags), (m) => {
        const eq = m.search(/[:=]/);
        if (eq >= 0) return `${m.slice(0, eq + 1)} [REDACTED]`;
        return '[REDACTED]';
      });
    }
  }
  return { text: out, redacted: hit };
}

/**
 * Tujuan note: vault atau lokal.
 *  - Kalau vault ga diset → lokal.
 *  - Kalau konten ada secret → lokal (walau vault diset).
 */
export function resolveNoteTarget(
  content: string,
): { dir: string; target: 'vault' | 'local'; reason: string } {
  const local = localNotesDir();
  const vault = vaultNotesDir();
  if (!vault) {
    return { dir: local, target: 'local', reason: 'vault tidak dikonfigurasi (config.yaml memory.vault_path)' };
  }
  const secret = detectSecrets(content);
  if (secret.hasSecret) {
    return {
      dir: local,
      target: 'local',
      reason: `konten mengandung secret (${secret.findings.join(', ')}) — tidak masuk vault`,
    };
  }
  return { dir: vault, target: 'vault', reason: 'aman untuk vault' };
}
