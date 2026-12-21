/** Tipe state squad untuk layer TUI (dipisah dari core JS). */
export type AgentStatus = 'pending' | 'running' | 'done' | 'error';

export interface SquadAgent {
  id: string | number;
  role: string;
  status: AgentStatus;
  error?: string;
}

export interface SquadState {
  task?: string;
  currentWave?: number | string;
  evidence?: number;
  agents: SquadAgent[];
}

// ── Shell TUI types (ex- Shell.tsx) ────────────────────────────────────────

export interface ShellLine {
  id: number;
  kind: 'user' | 'assistant' | 'system' | 'info' | 'error' | 'done' | 'block';
  text: string;
}

export interface TraceStep {
  id: number;
  tool: string;
  args: string;
  summary?: string;
  ok?: boolean;
  durationMs?: number;
}

export interface SidebarState {
  tasks?: Array<{ label: string; done: boolean; current?: boolean }>;
  session?: Record<string, string>;
  git?: { branch?: string; rev?: string };
  model?: string;
  evolve?: { queue: number; lastAt?: string };
}

export interface PickerState {
  items: Array<{ id: string; provider: string; free?: boolean; contextLength?: number }>;
  cursor: number;
  filter: string;
  title?: string;
}

export interface ShellState {
  model: string;
  thread: number | string;
  mode: string;
  provider: string;
  lines: ShellLine[];
  busy: boolean;
  status: string;
  traceSteps?: TraceStep[];
  ctxPercent?: number;
  ctxUsed?: number;
  ctxLimit?: number;
  evolveQueue?: number;
  toolTally?: Record<string, number>;
  costUsd?: number;
  streaming?: string | null;
  sidebar?: SidebarState;
  cwd?: string;
  currentModel?: string | null;
  providerMeta?: Record<string, { baseUrl?: string; hasKey?: boolean }>;
  picker?: PickerState | null;
  /** M103: ada pertanyaan approval/ask_user yang nunggu jawaban — input dibuka walau busy. */
  awaitingInput?: boolean;
}

export interface ShellApi {
  pushLine(line: Omit<ShellLine, 'id'>): void;
  setState(patch: Partial<ShellState>): void;
  setBusy(busy: boolean): void;
  setStatus(status: string): void;
  clear(): void;
  pushTrace(step: Omit<TraceStep, 'id'>): void;
  updateTrace(id: number, patch: Partial<TraceStep>): void;
  streamChunk(text: string): void;
  endStream(): void;
  waitUntilExit(): Promise<void>;
  openPicker(items: Array<{ id: string; provider: string; free?: boolean; contextLength?: number }>, title?: string): void;
  setPicker(patch: { cursor?: number; filter?: string }): void;
  closePicker(): void;
  /** M103: buka/tutup kunci input saat ada pertanyaan approval/ask_user. */
  setAwaitingInput(on: boolean): void;
}
