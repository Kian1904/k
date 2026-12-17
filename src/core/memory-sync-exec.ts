// src/core/memory-sync-exec.ts — Eksekusi sync cloud (M79).
//
// Transport git: bundle di-commit ke branch khusus (`memory-sync`) di remote
// private. Transport http: POST/GET ke server sync (endpoint /memory-sync).
// Alur:
//   push  → export bundle → tulis ke remote
//   pull  → ambil bundle dari remote → import + reindex lokal
//   cycle → push + (cloud evolve di luar agent) + pull

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  exportNotes,
  serializeBundle,
  parseBundle,
  importNotes,
  type Bundle,
} from './memory-sync.ts';
import { openMemoryDb, closeMemoryDb, reindexFromFiles, notesDir } from './memory-graph.ts';
import { localDataDir, vaultNotesDir, localNotesDir } from './memory-paths.ts';

function localDbPath(): string {
  return path.join(localDataDir(), 'memory.db');
}
import type { SyncConfig } from './memory-sync-config.ts';

export interface SyncResult {
  ok: boolean;
  step: string;
  detail?: string;
}

/** Git helper di temp dir (clone shallow dari remote). */
function gitWorkdir(remote: string, branch: string): { dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-sync-'));
  const run = (args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 60_000 });
  try {
    run(['init', '-q']);
    run(['remote', 'add', 'origin', remote]);
    // Branch sync mungkin belum ada di remote → coba fetch, kalau kosong lanjut.
    run(['config', 'user.email', 'kian@sync.local']);
    run(['config', 'user.name', 'kian-sync']);
    try {
      run(['fetch', '--depth', '1', 'origin', branch]);
      run(['checkout', '-q', '-B', branch, `origin/${branch}`]);
    } catch {
      // Branch belum ada di remote → bikin lokal, commit kosong sebagai base.
      run(['checkout', '-q', '--orphan', branch]);
      run(['commit', '--allow-empty', '-qm', 'init sync branch']);
    }
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** PUSH: export bundle lokal → tulis ke remote (git branch) . */
export function pushBundle(c: SyncConfig): SyncResult {
  if (c.mode !== 'cloud' || c.transport !== 'git') {
    return { ok: false, step: 'push', detail: 'mode/transport ga didukung' };
  }
  const bundle = exportNotes({ includeLocal: false });
  const { dir, cleanup } = gitWorkdir(c.remote, c.branch);
  try {
    const target = path.join(dir, 'bundle.json');
    const serialized = serializeBundle(bundle);
    // Idempoten: bandingkan KONTEN note (bukan metadata bundle seperti
    // created_at yang berubah tiap export). Kalau set note-nya sama →
    // jangan bikin commit kosong.
    if (fs.existsSync(target)) {
      try {
        const prev = parseBundle(fs.readFileSync(target, 'utf8'));
        const cur = parseBundle(serialized);
        const sameSet =
          prev.notes.length === cur.notes.length &&
          prev.notes.every((n) => {
            const m = cur.notes.find((x) => x.file === n.file);
            return m && m.content === n.content;
          });
        if (sameSet) {
          return { ok: true, step: 'push', detail: `sudah sinkron (${bundle.notes.length} note)` };
        }
      } catch { /* bundle lama rusak → overwrite */ }
    }
    fs.writeFileSync(target, serialized, 'utf8');
    execFileSync('git', ['add', 'bundle.json'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    if (!status.trim()) {
      return { ok: true, step: 'push', detail: `sudah sinkron (${bundle.notes.length} note)` };
    }
    execFileSync('git', ['commit', '-qm', `sync ${new Date().toISOString()} (${bundle.notes.length} notes)`], {
      cwd: dir, encoding: 'utf8', timeout: 30_000,
    });
    execFileSync('git', ['push', '-q', 'origin', `HEAD:refs/heads/${c.branch}`], {
      cwd: dir, encoding: 'utf8', timeout: 120_000,
    });
    return { ok: true, step: 'push', detail: `${bundle.notes.length} note → ${c.remote}` };
  } catch (e) {
    return { ok: false, step: 'push', detail: e instanceof Error ? e.message : String(e) };
  } finally {
    cleanup();
  }
}

/** PULL: ambil bundle dari remote → import + reindex lokal. */
export function pullBundle(c: SyncConfig): SyncResult {
  if (c.mode !== 'cloud' || c.transport !== 'git') {
    return { ok: false, step: 'pull', detail: 'mode/transport ga didukung' };
  }
  const { dir, cleanup } = gitWorkdir(c.remote, c.branch);
  try {
    const file = path.join(dir, 'bundle.json');
    if (!fs.existsSync(file)) {
      return { ok: false, step: 'pull', detail: 'bundle.json ga ada di remote' };
    }
    const bundle = parseBundle(fs.readFileSync(file, 'utf8'));
    const r = importNotes(bundle); // default → vault (bukan note lokal ber-secret)
    // Rebuild index dari file .md hasil import (file = sumber data).
    const db = openMemoryDb(localDbPath());
    const n = reindexFromFiles(db, [vaultNotesDir(), localNotesDir()].filter(Boolean) as string[]);
    closeMemoryDb();
    return {
      ok: true,
      step: 'pull',
      detail: `${r.written} ditulis, ${r.skipped} sama; reindex ${n} note`,
    };
  } catch (e) {
    return { ok: false, step: 'pull', detail: e instanceof Error ? e.message : String(e) };
  } finally {
    cleanup();
  }
}

/** CYCLE: push → (evolve di cloud dilakukan di luar agent) → pull. */
export function syncCycle(c: SyncConfig): { push: SyncResult; pull: SyncResult | null } {
  const push = pushBundle(c);
  if (!push.ok) return { push, pull: null };
  return { push, pull: pullBundle(c) };
}

// ── Transport HTTP ─────────────────────────────────────────────────────────

/** PUSH via HTTP POST (server sync harus implement POST /memory-sync). */
export async function pushBundleHttp(c: SyncConfig): Promise<SyncResult> {
  if (c.mode !== 'cloud' || c.transport !== 'http') {
    return { ok: false, step: 'push', detail: 'mode/transport ga didukung' };
  }
  const bundle = exportNotes({ includeLocal: false });
  try {
    const res = await fetch(`${c.remote.replace(/\/$/, '')}/memory-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: serializeBundle(bundle),
    });
    if (!res.ok) {
      return { ok: false, step: 'push', detail: `HTTP ${res.status}` };
    }
    return { ok: true, step: 'push', detail: `${bundle.notes.length} note → ${c.remote}` };
  } catch (e) {
    return { ok: false, step: 'push', detail: e instanceof Error ? e.message : String(e) };
  }
}

/** PULL via HTTP GET (server balikin bundle JSON). */
export async function pullBundleHttp(c: SyncConfig): Promise<SyncResult> {
  if (c.mode !== 'cloud' || c.transport !== 'http') {
    return { ok: false, step: 'pull', detail: 'mode/transport ga didukung' };
  }
  try {
    const res = await fetch(`${c.remote.replace(/\/$/, '')}/memory-sync`);
    if (!res.ok) return { ok: false, step: 'pull', detail: `HTTP ${res.status}` };
    const text = await res.text();
    const bundle = parseBundle(text);
    const r = importNotes(bundle);
    const db = openMemoryDb(localDbPath());
    const n = reindexFromFiles(db, [vaultNotesDir(), localNotesDir()].filter(Boolean) as string[]);
    closeMemoryDb();
    return {
      ok: true,
      step: 'pull',
      detail: `${r.written} ditulis, ${r.skipped} sama; reindex ${n} note`,
    };
  } catch (e) {
    return { ok: false, step: 'pull', detail: e instanceof Error ? e.message : String(e) };
  }
}
