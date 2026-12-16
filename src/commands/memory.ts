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
    const r = await evolvePass(g.db, g.notes);
    print('model', `Evolve pass: ${r.processed} note diproses, ${r.linked} link dibuat, ${r.superseded} superseded, ${r.decayed} decay`);
    const left = queueSize(g.db);
    if (left > 0) print('info', `${left} masih antre (diproses di pass berikutnya).`);
    return;
  }

  if (sub === 'sync') {
    const n = reindexFromFiles(g.db, g.notes);
    print('model', `Reindex: ${n} note dari file .md di ${g.notes}`);
    return;
  }

  print('warn', `Subcommand ga dikenal: "${sub}". Pilihan: status | list <q> | show <id> | evolve | sync`);
}
