// src/core/active-shell.ts — Akses ke shell TUI yang lagi jalan (M80i).
//
// Dipakai command (/model pick) untuk membuka picker DI DALAM TUI yang sama.
// Bikin Ink instance kedua = dua program rebut stdin = picker tidak tampil.

export interface ActiveShellLike {
  api: {
    openPicker(
      items: Array<{ id: string; provider: string; free?: boolean; contextLength?: number }>,
      title?: string,
    ): void;
    closePicker(): void;
    setState(patch: Record<string, unknown>): void;
    pushLine(line: { kind: string; text: string }): void;
  };
}

let _shell: ActiveShellLike | null = null;

export function setActiveShell(s: ActiveShellLike | null): void {
  _shell = s;
}

export function getActiveShell(): ActiveShellLike | null {
  return _shell;
}
