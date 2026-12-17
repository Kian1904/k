// src/commands/memory.ts — /memory command (M73, WS-1).
//
//
// /memory            → status memory graph (notes, links, queue, per type)
// /memory list [q]   → cari note (retrieval + link expansion)
// /memory evolve     → jalankan evolve pass sekarang (proses antrian)
// /memory show <id>  → tampilkan satu note
// /memory sync       → reindex dari file .md (untuk device yang cuma sync file)
//
// Written by K'

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { print, printBlock } from '../ui.js';
import {
  openMemoryDb,
  notesDir,
  getNote,
  retrieveNotes,
  reindexFromFiles,
  queueSize,
} from '../core/memory-graph.ts';
import { evolvePass, memoryStats } from '../core/memory-evolve.ts';

function dataDir(): string {
  const home = process.env.HOME || os.homedir();
  return path.join(home, '.kian_data');
}

/** Buka db memory graph (atau null kalau belum ada). */
function openGraph() {
  const dir = dataDir();
  const dbPath = path.join(dir, 'memory.db');
  if (!fs.existsSync(dbPath)) return null;
  return { db: openMemoryDb(dbPath), notes: notesDir(dir) };
}

export async function handleMemory(arg?: string): Promise<void> {
  const parts = (arg ?? '').trim().split(/\s+/).filter(Boolean);
  const sub = (parts[0] ?? '').toLowerCase();

  const g = openGraph();
  if (!g) {
    print('info', 'Memory graph belum ada. Pakai ACTION: remember dulu, atau /memory sync.');
    return;
  }

  if (sub === '' || sub === 'status') {
    const st = memoryStats(g.db);
    print('model', `Memory graph: ${st.notes} note (${st.latest} terbaru), ${st.links} link, ${st.queue} nunggu evolve`);
    const types = Object.entries(st.byType).map(([t, n]) => `${t}=${n}`).join(' · ');
    if (types) print('info', `Per tipe: ${types}`);
    print('info', `Folder note: ${g.notes}`);
    return;
  }

  if (sub === 'list' || sub === 'search') {
    const q = parts.slice(1).join(' ');
    if (!q) {
      print('warn', 'Pakai: /memory list <kata kunci>');
      return;
    }
    const hits = retrieveNotes(g.db, q, { limit: 8 });
    if (!hits.length) {
      print('info', `Ga ada note yang cocok dengan "${q}".`);
      return;
    }
    print('model', `${hits.length} note cocok:`);
    for (const h of hits) {
      printBlock(`${h.id} — ${h.title} [${h.type}]${h.is_latest ? '' : ' (superseded)'}\n${h.content.slice(0, 200)}`, 2);
    }
    return;
  }

  if (sub === 'show') {
    const id = parts[1];
    if (!id) {
      print('warn', 'Pakai: /memory show <id>');
      return;
    }
    const n = getNote(g.db, id);
    if (!n) {
      print('warn', `Note "${id}" ga ada.`);
      return;
    }
    printBlock(`${n.title} [${n.type}]\n${n.content}\n\npath: ${n.path}\nkeywords: ${n.keywords.join(', ')}\ntags: ${n.tags.join(', ')}\nstrength: ${n.strength} · accessed: ${n.retrieval_count}x`, 1);
    return;
  }

  if (sub === 'evolve') {
    // M75: `--smart` = pakai analyzer LLM (1 call per batch, biaya API != 0).
    // Default = heuristics (keyword overlap + deteksi konflik) → nol biaya.
    const smart = parts.includes('--smart');
    let batchAnalyze: undefined | ((batch: Array<{ note: unknown; candidates: unknown[] }>) => Promise<{ links?: unknown[]; supersedes?: unknown[] }>);
    if (smart) {
      try {
        const { askWithFallback } = await import('../providers.ts');
        const { loadProviders } = await import('../providers-registry.ts');
        const { createLlmAnalyzer } = await import('../core/memory-analyzer.ts');
        const hasKey = loadProviders().some((p) => p.active && p.apiKey);
        if (!hasKey) {
          print('warn', 'Ga ada provider dengan API key — fallback heuristics.');
        } else {
          const perNote = createLlmAnalyzer((sys, usr) => askWithFallback(sys, usr));
          batchAnalyze = async (batch) => {
            const links: Array<Record<string, unknown>> = [];
            const supersedes: Array<Record<string, unknown>> = [];
            for (const { note, candidates } of batch) {
              if (!candidates.length) continue;
              try {
                const r = await perNote(note as never, candidates as never);
                for (const l of r.links ?? []) links.push({ fromId: (note as { id: string }).id, ...l });
                for (const s of r.supersedes ?? []) supersedes.push({ fromId: (note as { id: string }).id, toId: s });
              } catch { /* note ini fallback heuristics */ }
            }
            return { links, supersedes };
          };
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        print('warn', `Analyzer LLM ga bisa dipakai (${msg}) — fallback heuristics.`);
      }
    }
    const r = await evolvePass(g.db, g.notes, { batchAnalyze } as never);
    print('model', `Evolve pass${smart ? ' (smart/LLM)' : ' (heuristics)'}: ${r.processed} note diproses, ${r.linked} link dibuat, ${r.superseded} superseded, ${r.decayed} decay`);
    const left = queueSize(g.db);
    if (left > 0) print('info', `${left} masih antre (diproses di pass berikutnya).`);
    return;
  }

  if (sub === 'sync' || sub === 'reindex') {
    const n = reindexFromFiles(g.db, g.notes);
    print('model', `Reindex: ${n} note dari file .md di ${g.notes}`);
    return;
  }

  // M76 — export/import bundle untuk sync antar device / cloud evolve.
  if (sub === 'export') {
    const { exportNotes, serializeBundle } = await import('../core/memory-sync.ts');
    const bundle = exportNotes({ includeLocal: false });
    const out = serializeBundle(bundle);
    const target = parts[1];
    if (target) {
      const fs = await import('node:fs');
      fs.writeFileSync(target, out, 'utf8');
      print('model', `Export: ${bundle.notes.length} note → ${target}`);
    } else {
      // Ke stdout (bisa di-pipe ke file / dikirim ke device lain).
      process.stdout.write(out + '\n');
    }
    return;
  }

  if (sub === 'import') {
    const file = parts[1];
    if (!file) {
      print('warn', 'Pakai: /memory import <bundle.json>');
      return;
    }
    const fs = await import('node:fs');
    if (!fs.existsSync(file)) {
      print('warn', `File "${file}" ga ada.`);
      return;
    }
    const { parseBundle, importNotes } = await import('../core/memory-sync.ts');
    try {
      const bundle = parseBundle(fs.readFileSync(file, 'utf8'));
      const res = importNotes(bundle);
      // Rebuild index dari file hasil import (file = sumber kebenaran).
      const { vaultNotesDir, localNotesDir } = await import('../core/memory-paths.ts');
      const n = reindexFromFiles(g.db, [vaultNotesDir(), localNotesDir()].filter(Boolean) as string[]);
      print('model', `Import: ${res.written} ditulis, ${res.skipped} sama. Reindex ${n} note.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      print('warn', `Import gagal: ${msg}`);
    }
    return;
  }

  // M79 — push/pull cloud sync (hybrid local/cloud).
  if (sub === 'push' || sub === 'pull') {
    const { readSyncConfig, validateSyncConfig } = await import('../core/memory-sync-config.ts');
    const cfg = readSyncConfig();
    const err = validateSyncConfig(cfg);
    if (err) {
      print('warn', err);
      return;
    }
    if (cfg.mode !== 'cloud') {
      print('warn', 'Sync mode = local. Pindah dulu: /setup sync cloud <remote-url>');
      return;
    }
    const exec = await import('../core/memory-sync-exec.ts');
    const isGit = cfg.transport === 'git';
    if (sub === 'push') {
      const r = isGit ? exec.pushBundle(cfg) : await exec.pushBundleHttp(cfg);
      print(r.ok ? 'model' : 'warn', `Push: ${r.detail}`);
      return;
    }
    const r = isGit ? exec.pullBundle(cfg) : await exec.pullBundleHttp(cfg);
    print(r.ok ? 'model' : 'warn', `Pull: ${r.detail}`);
    return;
  }

  if (sub === 'syncall') {
    const { readSyncConfig } = await import('../core/memory-sync-config.ts');
    const cfg = readSyncConfig();
    if (cfg.mode !== 'cloud') {
      print('warn', 'Sync mode = local. Ga ada yang di-sync.');
      return;
    }
    const exec = await import('../core/memory-sync-exec.ts');
    const isGit = cfg.transport === 'git';
    const push = isGit ? exec.pushBundle(cfg) : await exec.pushBundleHttp(cfg);
    print(push.ok ? 'model' : 'warn', `Push: ${push.detail}`);
    if (!push.ok) return;
    const pull = isGit ? exec.pullBundle(cfg) : await exec.pullBundleHttp(cfg);
    print(pull.ok ? 'model' : 'warn', `Pull: ${pull.detail}`);
    return;
  }

  print(
    'warn',
    `Subcommand ga dikenal: "${sub}". Pilihan: status | list <q> | show <id> | evolve | sync | export [file] | import <file> | push | pull | syncall`
  );
}
