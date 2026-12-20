// src/core/memory-auto-sync.ts — M87 (WS-1 sisa M76): auto-sync memory berkala.
//
// Sebelumnya sync cloud cuma jalan: (a) manual lewat `/memory push|pull|syncall`,
// atau (b) push sekali setelah task selesai kalau `sync.auto` nyala. Hasil evolve
// dari cloud (device lain) baru ketarik kalau user inget `/memory pull`.
//
// Modul ini: scheduler ringan di dalam REPL — tiap tick (default 30 detik) cek
// config `sync.intervalMin` (0 = mati), kalau sudah jatuh tempo → push + pull
// (dua arah). Lewat kalau sedang ada task jalan (`isBusy`), lewat kalau ada
// sync lain in-flight, dan tidak pernah melempar error (best-effort).
//
// Semua dependensi (config, sync, waktu) di-inject supaya bisa dites tanpa
// jaringan / tanpa config asli.

import { readSyncConfig, type SyncConfig } from './memory-sync-config.ts';

export interface AutoSyncOutcomeBase {
  ran: boolean;
}

export type AutoSyncSkipReason = 'local' | 'no-interval' | 'busy' | 'in-flight' | 'not-due' | 'invalid';

export type AutoSyncOutcome =
  | { ran: false; reason: AutoSyncSkipReason }
  | { ran: true; ok: boolean; detail?: string };

export interface AutoSyncDeps {
  readConfig?: () => SyncConfig;
  /** push + pull (dua arah). Default: memory-sync-exec (git / http). */
  sync?: (cfg: SyncConfig) => Promise<{ ok: boolean; detail?: string }>;
  /** true = lagi ada task jalan → tunda sync. */
  isBusy?: () => boolean;
  now?: () => number;
  /** interval cek scheduler (default 30_000 ms). */
  tickMs?: number;
}

export interface AutoSyncStatus {
  running: boolean;
  inFlight: boolean;
  lastRunAt: number | null;
  lastOutcome: AutoSyncOutcome | null;
}

async function defaultSync(cfg: SyncConfig): Promise<{ ok: boolean; detail?: string }> {
  const exec = await import('./memory-sync-exec.ts');
  const isGit = cfg.transport === 'git';
  const push = isGit ? exec.pushBundle(cfg) : await exec.pushBundleHttp(cfg);
  if (!push.ok) return { ok: false, detail: `push: ${push.detail}` };
  const pull = isGit ? exec.pullBundle(cfg) : await exec.pullBundleHttp(cfg);
  if (!pull.ok) return { ok: false, detail: `pull: ${pull.detail}` };
  return { ok: true, detail: `${push.detail}; ${pull.detail}` };
}

export function createMemoryAutoSync(deps: AutoSyncDeps = {}) {
  const readConfig = deps.readConfig ?? readSyncConfig;
  const sync = deps.sync ?? defaultSync;
  const isBusy = deps.isBusy ?? (() => false);
  const now = deps.now ?? Date.now;
  const tickMs = deps.tickMs ?? 30_000;

  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;
  let lastRunAt: number | null = null;
  let lastOutcome: AutoSyncOutcome | null = null;

  async function tick(): Promise<AutoSyncOutcome> {
    if (inFlight) return { ran: false, reason: 'in-flight' };

    let cfg: SyncConfig;
    try {
      cfg = readConfig();
    } catch {
      return { ran: false, reason: 'invalid' };
    }
    if (cfg.mode !== 'cloud' || !cfg.remote) return { ran: false, reason: 'local' };

    const intervalMin = Number(cfg.intervalMin) || 0;
    if (intervalMin <= 0) return { ran: false, reason: 'no-interval' };
    if (isBusy()) return { ran: false, reason: 'busy' };
    if (lastRunAt !== null && now() - lastRunAt < intervalMin * 60_000) {
      return { ran: false, reason: 'not-due' };
    }

    inFlight = true;
    try {
      const r = await sync(cfg);
      lastRunAt = now();
      lastOutcome = { ran: true, ok: r.ok, detail: r.detail };
      return lastOutcome;
    } catch (e) {
      lastRunAt = now();
      lastOutcome = { ran: true, ok: false, detail: e instanceof Error ? e.message : String(e) };
      return lastOutcome;
    } finally {
      inFlight = false;
    }
  }

  function start(): void {
    if (timer) return;
    timer = setInterval(() => { void tick(); }, tickMs);
    // Jangan tahan event loop: REPL bisa exit bersih walau timer masih hidup.
    if (typeof (timer as { unref?: () => void }).unref === 'function') {
      (timer as { unref: () => void }).unref();
    }
  }

  function stop(): void {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  function status(): AutoSyncStatus {
    return { running: timer !== null, inFlight, lastRunAt, lastOutcome };
  }

  return { tick, start, stop, status };
}
