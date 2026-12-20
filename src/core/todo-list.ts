// Written by K'
// M91: todo-list helpers (action `todo`) — checklist langkah kerja buat task ini.
//
// Format ITEMS (per baris):  "- baca file"  /  "[x] edit"  /  "1. test"
// Status `[x]` = selesai. Murni (tanpa I/O) supaya gampang dites.

export interface TodoItem {
  text: string;
  done: boolean;
}

export function parseTodoItems(raw: unknown): TodoItem[] {
  const lines = String(raw ?? '').split('\n');
  const items: TodoItem[] = [];
  for (const lineRaw of lines) {
    let line = lineRaw.replace(/^\s*[-*]\s*/, '').replace(/^\s*\d+[.)]\s*/, '').trim();
    if (!line) continue;
    let done = false;
    if (/^\[x\]\s*/i.test(line)) { done = true; line = line.replace(/^\[x\]\s*/i, ''); }
    else if (/^\[\s*\]\s*/.test(line)) { line = line.replace(/^\[\s*\]\s*/, ''); }
    if (line.trim()) items.push({ text: line.trim(), done });
  }
  return items;
}

export function formatTodoList(items: TodoItem[]): string {
  return items.map((it, i) => `${it.done ? '[x]' : '[ ]'} ${i + 1}. ${it.text}`).join('\n');
}

export function todoSummary(items: TodoItem[]): string {
  const done = items.filter((i) => i.done).length;
  return `${done}/${items.length} selesai`;
}
