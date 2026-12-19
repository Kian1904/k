// src/commands/tools.ts — /tools command (M83, WS-4 T2).
//
// /tools           → daftar semua action di tool registry
// /tools <kata>    → filter nama/summary
//
// Written by K'

import { listTools } from '../core/tool-registry.ts';
import { print, printBlock } from '../ui.js';

export function handleTools(arg?: string): void {
  const q = (arg ?? '').trim().toLowerCase();
  const all = listTools();
  const hits = q
    ? all.filter((t) => t.name.includes(q) || t.summary.toLowerCase().includes(q))
    : all;

  if (!hits.length) {
    print('warn', `Ga ada tool yang cocok dengan "${q}".`);
    return;
  }

  print('model', `Tool registry: ${all.length} action`);
  for (const t of hits) {
    printBlock(`${t.name} [${t.group}] — ${t.summary}`, 2);
  }
}
