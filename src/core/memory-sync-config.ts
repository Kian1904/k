// src/core/memory-sync-config.ts — Konfigurasi mode sync (M79, WS-1 hybrid).
//
// Dua mode:
//   local (DEFAULT): evolve jalan di device ini. Nol infrastruktur, nol biaya.
//   cloud          : evolve dikirim ke server/box (via git remote atau URL),
//                    hasil di-pull balik. Device ini tetap sumber file .md.
//
// Disimpan di config.local.yaml (private, gitignored) di bawah key `sync`:
//
//   sync:
//     mode: local            # local | cloud
//     remote: ""             # cloud saja: URL git remote ATAU base URL server
//     transport: git         # cloud saja: git | http
//     branch: memory-sync    # branch tempat bundle ditulis (git)
//     auto: false            # evolve pass otomatis setelah task selesai?
//     intervalMin: 0         # M87: auto-sync (push+pull) tiap N menit; 0 = mati
//
// Written by K'

import fs from 'node:fs';
import { CONFIG_LOCAL_PATH } from '../config-store.ts';
import { parseMiniYaml, stringifyMiniYaml, type YamlValue } from '../config-store.ts';

export type SyncMode = 'local' | 'cloud';
export type SyncTransport = 'git' | 'http';

export interface SyncConfig {
  mode: SyncMode;
  /** cloud: git remote URL atau base URL HTTP server. */
  remote: string;
  transport: SyncTransport;
  /** cloud+git: branch tempat bundle ditulis. */
  branch: string;
  /** Evolve pass otomatis setelah task selesai (local mode). */
  auto: boolean;
  /** Auto-sync berkala (push+pull) tiap N menit; 0 = mati (M87). */
  intervalMin: number;
}

export const SYNC_DEFAULTS: SyncConfig = {
  mode: 'local',
  remote: '',
  transport: 'git',
  branch: 'memory-sync',
  auto: false,
  intervalMin: 0,
};

/** Baca config sync dari config.local.yaml (merge dengan default). */
export function readSyncConfig(configPath = CONFIG_LOCAL_PATH): SyncConfig {
  const out: SyncConfig = { ...SYNC_DEFAULTS };
  if (!fs.existsSync(configPath)) return out;
  try {
    const parsed = parseMiniYaml(fs.readFileSync(configPath, 'utf8'));
    const sync = parsed['sync'];
    if (!sync || typeof sync !== 'object' || Array.isArray(sync)) return out;
    const s = sync as Record<string, YamlValue>;
    if (s.mode === 'local' || s.mode === 'cloud') out.mode = s.mode;
    if (typeof s.remote === 'string') out.remote = s.remote;
    if (s.transport === 'git' || s.transport === 'http') out.transport = s.transport;
    if (typeof s.branch === 'string' && s.branch) out.branch = s.branch;
    if (typeof s.auto === 'boolean') out.auto = s.auto;
    if (typeof s.intervalMin === 'number' && Number.isFinite(s.intervalMin)) {
      out.intervalMin = Math.max(0, Math.floor(s.intervalMin));
    }
  } catch {
    // config rusak → default (jangan crash boot)
  }
  return out;
}

/** Tulis config sync ke config.local.yaml (merge per key, ga ngerusak key lain). */
export function writeSyncConfig(
  patch: Partial<SyncConfig>,
  configPath = CONFIG_LOCAL_PATH,
): SyncConfig {
  const current = readSyncConfig(configPath);
  const merged: SyncConfig = { ...current, ...patch };
  let doc: Record<string, YamlValue> = {};
  if (fs.existsSync(configPath)) {
    try {
      doc = parseMiniYaml(fs.readFileSync(configPath, 'utf8')) as Record<string, YamlValue>;
    } catch {
      doc = {};
    }
  }
  doc['sync'] = {
    mode: merged.mode,
    remote: merged.remote,
    transport: merged.transport,
    branch: merged.branch,
    auto: merged.auto,
    intervalMin: merged.intervalMin,
  };
  fs.writeFileSync(configPath, stringifyMiniYaml(doc), 'utf8');
  return merged;
}

/** Validasi config cloud: remote wajib, format harus masuk akal. */
export function validateSyncConfig(c: SyncConfig): string | null {
  if (c.mode === 'local') return null;
  if (!c.remote) return 'mode cloud butuh "sync.remote" (URL git remote atau base URL server)';
  if (c.transport === 'git') {
    // git URL: https://…, git@…, atau path lokal
    if (!/^(https?:\/\/|git@|\/|\.\/)/.test(c.remote)) {
      return `"${c.remote}" bukan URL git yang valid (https://…, git@…, atau path)`;
    }
  } else if (!/^https?:\/\//.test(c.remote)) {
    return `"${c.remote}" bukan URL http(s)`;
  }
  return null;
}
