// lib/commands/usage.ts - /usage command handler

import { print, printBlock } from '../ui.js'

/**
 * Statistik sesi yang ditampilkan /usage.
 *
 * Nama field mengikuti bentuk yang BENAR dari `createSessionStats()`
 * (src/core/repl-session.ts): `tasks`, bukan `task`. Sebelumnya handler ini
 * membaca `stats.task` yang tidak pernah ada, jadi baris pertama selalu
 * mencetak "Tasks: undefined" — bug yang ketangkep waktu mengetik modul ini.
 */
export interface SessionStats {
  tasks: number;
  llmCalls: number;
  byProvider: Record<string, number>;
  byAction: Record<string, number>;
}

/**
 * Handle /usage command.
 */
export function handleUsage(stats: SessionStats): void {
  print('usage', `Tasks: ${stats.tasks} | LLM calls: ${stats.llmCalls}`);

  if (Object.keys(stats.byProvider).length > 0) {
    print('usage', 'Per provider:');
    Object.entries(stats.byProvider)
      .sort((a, b) => b[1] - a[1])
      .forEach(([name, count]) => printBlock(`${name}: ${count}`, 6));
  }

  if (Object.keys(stats.byAction).length > 0) {
    print('usage', 'Per action:');
    Object.entries(stats.byAction)
      .sort((a, b) => b[1] - a[1])
      .forEach(([action, count]) => printBlock(`${action}: ${count}`, 6));
  }
}
