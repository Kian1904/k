// src/commands/task.ts — /task command (M99): lihat task history + status.
//
// /task             → daftar task (dari journal file)
// /task show <id>   → detail satu task
// /task summary <id>→ ringkasan task (replay journal)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { print, printBlock } from '../ui.js';
import { listTaskFiles, taskSummaryFromJournal, readJournal, replayJournal, taskPath, defaultJournalDir } from '../task-journal.ts';

function formatTime(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export async function handleTask(arg?: string): Promise<void> {
  const parts = (arg ?? '').trim().split(/\s+/).filter(Boolean);
  const sub = (parts[0] ?? '').toLowerCase();

  if (sub === '' || sub === 'list') {
    const files = listTaskFiles();
    if (files.length === 0) {
      print('info', 'Belum ada task journal.');
      return;
    }
    print('model', `${files.length} task:`);
    for (const f of files.slice(-20).reverse()) {
      const summary = taskSummaryFromJournal(f);
      if (!summary) continue;
      const label = summary.terminal ? '' : ' ● aktif';
      const id = summary.taskId || path.basename(f, '.jsonl');
      printBlock(`${id} — ${(summary.goal || '-').slice(0, 60)}${label}`);
      printBlock(`  status: ${summary.status} · ${summary.actions} aksi · ${summary.verifiedCount}✓ ${summary.unverifiedCount}✗ · ${formatTime(summary.updatedAt)}`, 2);
    }
    return;
  }

  if (sub === 'show' || sub === 'detail') {
    const id = parts.slice(1).join(' ');
    if (!id) { print('warn', 'Pakai: /task show <id>'); return; }
    const dir = defaultJournalDir();
    const fp = taskPath(dir, id);
    if (!fs.existsSync(fp)) { print('warn', `Task "${id}" ga ada. Cek /task list.`); return; }
    const entries = readJournal(fp);
    if (entries.length === 0) { print('warn', 'Journal kosong.'); return; }
    const state = replayJournal(entries);
    printBlock(`Task: ${state.goal || '-'}`);
    printBlock(`Status: ${state.status || '-'} · ${state.actions.length} aksi · ${formatTime(state.startedAt)} – ${formatTime(state.updatedAt)}`);
    for (const a of state.actions) {
      const icon = a.verified ? '✓' : '✗';
      const err = a.error ? ` — ${a.error.slice(0, 60)}` : '';
      printBlock(`  ${icon} ${a.action}${a.target ? ` → ${a.target}` : ''}${err}`, 1);
    }
    if (Object.keys(state.acceptance).length) {
      print('info', 'Acceptance criteria:');
      for (const [id, ac] of Object.entries(state.acceptance)) {
        printBlock(`  ${ac.status === 'completed' ? '✓' : '○'} ${id}: ${ac.evidence?.slice(0, 100) || '-'}`, 1);
      }
    }
    if (state.notes.length) {
      print('info', 'Catatan:');
      for (const n of state.notes) printBlock(`  · ${n.text?.slice(0, 120) || '-'}`, 1);
    }
    return;
  }

  print('warn', `Subcommand ga dikenal: "${sub}". Pilihan: list | show <id>`);
}
