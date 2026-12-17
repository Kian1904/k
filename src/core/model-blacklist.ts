// src/core/model-blacklist.ts — Blacklist model (M80g).
//
// User: "GW GA SUKA MODEL NVIDIA, BLOCK AND FUCKING BLACKLIST THAT".
// Jadi model yangjevil blacklist PERMANEN — ga bisa dipakai, although
// provider-nya (API host) boleh.
//
// Bentuk blacklist: prefix wildcard. Default: semua model NVIDIA (prefix
// `nvidia/`, termasuk nemotron/nyx dll).
//
// Config (config.local.yaml, opsional):
//   blacklist:
//     models:
//       - nvidia/
//       - some-org/     # prefix lain
//     fallback:
//       openrouter: mistralai/mistral-large-2512   # model pengganti per provider
//
// Written by K'

import fs from 'node:fs';
import { CONFIG_LOCAL_PATH, parseMiniYaml } from '../config-store.ts';

/** Prefix model yang diblokir permanen. */
export const DEFAULT_BLACKLIST_PATTERNS: string[] = ['nvidia/'];

/** Cocokkan id model dengan pola blacklist (prefix, case-insensitive). */
export function isBlacklisted(model: string, patterns: string[] = DEFAULT_BLACKLIST_PATTERNS): boolean {
  const m = String(model ?? '').trim().toLowerCase();
  if (!m) return false;
  return patterns.some((p) => {
    const pat = String(p ?? '').trim().toLowerCase();
    if (!pat) return false;
    return m.startsWith(pat);
  });
}

/** Baca pola + fallback dari config.local.yaml (kalau ada). */
export function readBlacklistConfig(configPath?: string): {
  patterns: string[];
  fallback: Record<string, string>;
} {
  const out = { patterns: [...DEFAULT_BLACKLIST_PATTERNS], fallback: {} as Record<string, string> };
  try {
    const p = configPath ?? CONFIG_LOCAL_PATH;
    if (!fs.existsSync(p)) return out;
    const doc = parseMiniYaml(fs.readFileSync(p, 'utf8'));
    const bl = doc['blacklist'];
    if (!bl || typeof bl !== 'object' || Array.isArray(bl)) return out;
    const b = bl as Record<string, unknown>;
    if (Array.isArray(b.models)) {
      const extra = b.models.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
      if (extra.length) out.patterns = [...new Set([...out.patterns, ...extra])];
    }
    if (b.fallback && typeof b.fallback === 'object' && !Array.isArray(b.fallback)) {
      for (const [k, v] of Object.entries(b.fallback as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim()) out.fallback[k] = v.trim();
      }
    }
  } catch {
    // config rusak → default blacklist tetap berlaku
  }
  return out;
}
