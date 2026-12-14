// src/core/file-execution.ts — Pure planning/formatting for edit and destructive file actions.
//
// Sebelumnya file ini JS dengan parameter default `info = {}`. Itu bukan cuma
// soal tipe: `{}` bukan hasil `inspectTarget`, jadi kalau pemanggil kelupaan
// mengirim `info`, `describeTarget`/`formatDestructivePreview` jalan dengan
// bentuk yang salah. Sekarang `info` bertipe `TargetInfo` (dari file-ops.ts),
// dan pemanggil yang tidak punya info wajib bilang eksplisit.
import type { TargetInfo } from '../file-ops.ts';

export interface EditPlan {
  action: 'edit';
  target: string;
  oldContent: string;
  newContent: string;
  existedBefore: boolean;
}

export interface DestructivePlan {
  action: string;
  target: string;
  dest: string | null;
  info: TargetInfo;
}

export function buildEditPlan(target: string, oldContent = '', newContent = ''): EditPlan {
  return { action: 'edit', target, oldContent: String(oldContent), newContent: String(newContent), existedBefore: String(oldContent).length > 0 };
}

export function buildDestructivePlan(action: string, target: string, dest: string | undefined | null, info: TargetInfo): DestructivePlan {
  return { action, target, dest: dest || null, info };
}

export function destructiveVerb(action: string, dest?: string | null): string {
  if (action === 'delete') return 'dihapus';
  if (action === 'rename') return `di-rename ke ${dest}`;
  return `dipindah ke ${dest}`;
}

export function formatDestructivePreview({ action, target, info, description = '' }: {
  action: string;
  target: string;
  info: TargetInfo;
  description?: string;
}): string {
  if (!info.ok) return description;
  if (info.kind === 'file_binary') return description;
  if (action !== 'delete' || info.kind !== 'file') return description;
  const lines = info.preview.split('\n').map((line: string, i: number) => `  ${i + 1} | ${line}`).join('\n');
  return `${description}\n\nIsi yang bakal DIHAPUS:\n${lines}${info.more > 0 ? `\n  ... (${info.more} baris lagi)` : ''}`;
}
