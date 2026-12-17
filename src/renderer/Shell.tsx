/**
 * Shell.tsx — ink shell utama KIANNNNN (M58).
 *
 * Menggantikan readline REPL dengan UI ink: header status, output area
 * (scrollable), input box, dan status bar. Dipakai kalau K_UI=ink + TTY.
 *
 * Desain: shell ini "dumb" — dia cuma render state + kirim input ke caller.
 * Semua logic (routing, approval, task) tetap di repl.js. Ini menjaga
 * boundary: TUI = daun, core = akar.
 */
import React, { useState, useEffect, useRef } from 'react';
import { Box, Text, useInput, useApp, render as inkRender, useStdout } from 'ink';
import { Trace, type TraceStep } from './Trace.tsx';
import { StatusBar } from './StatusBar.tsx';
import { Spinner } from './Spinner.tsx';
import { Sidebar, type SidebarState } from './Sidebar.tsx';
import { PulseLine } from './PulseLine.tsx';
import { shortenCwd } from './paths.ts';

/** Ambang desktop: sidebar muncul mulai lebar ini. */
export const DESKTOP_MIN_WIDTH = 100;

export interface ShellLine {
  id: number;
  kind: 'user' | 'assistant' | 'system' | 'info' | 'error' | 'done' | 'block';
  text: string;
}

export interface ShellState {
  model: string;
  thread: number | string;
  mode: string;
  provider: string;
  lines: ShellLine[];
  busy: boolean;
  status: string;
  /** M68 (WS-2) — opsional: belum dipakai caller lama = fitur tidak muncul. */
  traceSteps?: TraceStep[];
  ctxPercent?: number;
  evolveQueue?: number;
  toolTally?: Record<string, number>;
  costUsd?: number;
  /** Streaming assistant text (sedang mengalir, belum final). */
  streaming?: string | null;
  /** M68 tahap-3 — data sidebar desktop (opsional; kosong = sidebar skip seksi). */
  sidebar?: SidebarState;
  /** M69 — cwd buat PulseLine/WarpBar (dipendekkan otomatis ~). */
  cwd?: string;
  /** M80i — model yang lagi dipakai (untuk tanda "← dipakai" di picker). */
  currentModel?: string | null;
  /** M80i — mode picker model (TUI yang sama, bukan Ink instance kedua). */
  picker?: {
    items: Array<{ id: string; provider: string; free?: boolean; contextLength?: number }>;
    cursor: number;
    filter: string;
    title?: string;
  } | null;
}

export interface ShellApi {
  pushLine(line: Omit<ShellLine, 'id'>): void;
  setState(patch: Partial<ShellState>): void;
  setBusy(busy: boolean): void;
  setStatus(status: string): void;
  clear(): void;
  /** M68 — tambah step trace baru (ok undefined = running). */
  pushTrace(step: Omit<TraceStep, 'id'>): void;
  /** M68 — update step trace (biasanya: isi summary + ok saat selesai). */
  updateTrace(id: number, patch: Partial<TraceStep>): void;
  /** M68 — streaming assistant: append chunk ke buffer streaming. */
  streamChunk(text: string): void;
  /** M68 — finalisasi streaming buffer jadi line assistant biasa. */
  endStream(): void;
  waitUntilExit(): Promise<void>;
  /** M80i — buka picker model (mode di dalam TUI yang sama). */
  openPicker(items: Array<{ id: string; provider: string; free?: boolean; contextLength?: number }>, title?: string): void;
  /** M80i — update state picker (cursor/filter). */
  setPicker(patch: { cursor?: number; filter?: string }): void;
  /** M80i — tutup picker, kembali ke layar utama. */
  closePicker(): void;
}

const KIND_COLOR: Record<string, string> = {
  user: 'cyan',
  assistant: 'white',
  system: 'magenta',
  info: 'blue',
  error: 'red',
  done: 'green',
  block: 'gray',
};

const KIND_PREFIX: Record<string, string> = {
  user: '> ',
  assistant: '',
  system: '· ',
  info: '· ',
  error: '! ',
  done: '✓ ',
  block: '  ',
};

/** Potong baris lama biar output gak meledak (jaga RAM + render). */
const MAX_LINES = 200;
/** Potong trace steps (M68) — sama alasan dengan MAX_LINES. */
const MAX_TRACE = 40;

export function Shell({
  initialState,
  onSubmit,
  onExit,
  apiRef,
  onPickerSelect,
  onPickerCancel,
}: {
  initialState: ShellState;
  onSubmit: (input: string) => void;
  onExit: () => void;
  apiRef: { current: ShellApi | null };
  /** M80i — model dipilih di picker (TUI yang sama). */
  onPickerSelect?: (item: { id: string; provider: string }) => void;
  /** M80i — picker dibatalkan (Esc). */
  onPickerCancel?: () => void;
}): React.ReactElement {
  const [state, setState] = useState<ShellState>(initialState);
  const [input, setInput] = useState('');
  const [cursor, setCursor] = useState(0);
  const { exit } = useApp();
  const nextId = useRef(1);
  const traceId = useRef(1);
  const streamBuf = useRef('');

  // Expose API ke caller (repl.js) — biar bisa push output dari luar.
  useEffect(() => {
    apiRef.current = {
      pushLine(line) {
        setState((s) => {
          const lines = [...s.lines, { ...line, id: nextId.current++ }];
          return { ...s, lines: lines.length > MAX_LINES ? lines.slice(-MAX_LINES) : lines };
        });
      },
      setState(patch) {
        setState((s) => ({ ...s, ...patch }));
      },
      setBusy(busy) {
        setState((s) => ({ ...s, busy }));
      },
      setStatus(status) {
        setState((s) => ({ ...s, status }));
      },
      clear() {
        setState((s) => ({ ...s, lines: [] }));
      },
      pushTrace(step) {
        setState((s) => {
          const stepFull: TraceStep = { ...step, id: traceId.current++ };
          const steps = [...(s.traceSteps ?? []), stepFull];
          return { ...s, traceSteps: steps.slice(-MAX_TRACE) };
        });
      },
      updateTrace(id, patch) {
        setState((s) => {
          const steps = (s.traceSteps ?? []).map((t) => (t.id === id ? { ...t, ...patch } : t));
          return { ...s, traceSteps: steps };
        });
      },
      streamChunk(text) {
        streamBuf.current += text;
        setState((s) => ({ ...s, streaming: streamBuf.current }));
      },
      endStream() {
        const text = streamBuf.current;
        streamBuf.current = '';
        setState((s) => {
          if (!text) return { ...s, streaming: null };
          const lines = [...s.lines, { id: nextId.current++, kind: 'assistant' as const, text }];
          return {
            ...s,
            streaming: null,
            lines: lines.length > MAX_LINES ? lines.slice(-MAX_LINES) : lines,
          };
        });
      },
      openPicker(items, title) {
        setState((s) => ({
          ...s,
          picker: { items, cursor: 0, filter: '', title: title ?? 'Pilih model' },
          lines: [],
        }));
      },
      setPicker(patch) {
        setState((s) =>
          s.picker
            ? { ...s, picker: { ...s.picker, ...patch } }
            : s,
        );
      },
      closePicker() {
        setState((s) => ({ ...s, picker: null }));
      },
      waitUntilExit: () => Promise.resolve(),
    };
    return () => { apiRef.current = null; };
  }, [apiRef]);

  useInput((ch, key) => {
    // M80i — MODE PICKER: keyboard diarahkan ke picker (↑↓, Enter, Esc, filter).
    // Priority di atas busy: picker harus tetap bisa dipakai.
    if (state.picker) {
      const p = state.picker;
      const filtered = p.filter.trim()
        ? p.items.filter(
            (m) =>
              m.id.toLowerCase().includes(p.filter.trim().toLowerCase()) ||
              m.provider.toLowerCase().includes(p.filter.trim().toLowerCase()),
          )
        : p.items;
      const cur = Math.min(p.cursor, Math.max(0, filtered.length - 1));

      if (key.escape) {
        // M80i: teruskan ke handler (command /model pick).
        void import('../core/picker-handler.ts').then((m) => m.pickerCancel());
        onPickerCancel?.();
        return;
      }
      if (key.return) {
        const picked = filtered[cur];
        if (picked) {
          void import('../core/picker-handler.ts').then((m) =>
            m.pickerSelect({ id: picked.id, provider: picked.provider }),
          );
          onPickerSelect?.(picked);
        } else {
          void import('../core/picker-handler.ts').then((m) => m.pickerCancel());
          onPickerCancel?.();
        }
        return;
      }
      if (key.upArrow || (key.ctrl && ch === 'p')) {
        setState((s) =>
          s.picker ? { ...s, picker: { ...s.picker, cursor: Math.max(0, cur - 1) } } : s,
        );
        return;
      }
      if (key.downArrow || (key.ctrl && ch === 'n')) {
        setState((s) =>
          s.picker
            ? { ...s, picker: { ...s.picker, cursor: Math.min(filtered.length - 1, cur + 1) } }
            : s,
        );
        return;
      }
      if (key.pageUp) {
        setState((s) =>
          s.picker ? { ...s, picker: { ...s.picker, cursor: Math.max(0, cur - 5) } } : s,
        );
        return;
      }
      if (key.pageDown) {
        setState((s) =>
          s.picker
            ? { ...s, picker: { ...s.picker, cursor: Math.min(filtered.length - 1, cur + 5) } }
            : s,
        );
        return;
      }
      if (key.backspace || key.delete) {
        setState((s) =>
          s.picker ? { ...s, picker: { ...s.picker, filter: s.picker.filter.slice(0, -1) } } : s,
        );
        return;
      }
      if (ch && !key.ctrl && !key.meta && ch !== ' ') {
        setState((s) =>
          s.picker ? { ...s, picker: { ...s.picker, filter: s.picker.filter + ch, cursor: 0 } } : s,
        );
      }
      return;
    }

    if (state.busy) return; // input dikunci saat agent kerja

    if (key.return) {
      const value = input.trim();
      setInput('');
      setCursor(0);
      if (value) onSubmit(value);
      return;
    }
    if (key.ctrl && ch === 'c') {
      onExit();
      exit();
      return;
    }
    if (key.backspace || key.delete) {
      setInput((v) => v.slice(0, -1));
      return;
    }
    if (key.tab) {
      // autocomplete sederhana: kalau mulai '/', lengkapi ke command pertama yang cocok
      if (input.startsWith('/')) {
        const cmds = ['/help', '/exit', '/model', '/usage', '/auth', '/connect', '/rollback', '/route', '/squad', '/clear'];
        const match = cmds.find((c) => c.startsWith(input) && c !== input);
        if (match) setInput(match);
      }
      return;
    }
    if (ch && !key.ctrl && !key.meta) {
      setInput((v) => v + ch);
    }
  });

  const { stdout } = useStdout();
  const termWidth = stdout?.columns ?? 80;
  const isDesktop = termWidth >= DESKTOP_MIN_WIDTH;
  const sidebarWidth = 28;

  const visible = state.lines.slice(-MAX_LINES);
  const mainContent = state.picker ? (
    <ModelPickerPanel
      picker={state.picker}
      currentProvider={state.provider}
      currentModel={state.currentModel}
    />
  ) : (
    <>
      {/* Output area */}
      <Box flexDirection="column" paddingX={1} minHeight={6}>
        {visible.length === 0 && !state.streaming && !(state.traceSteps && state.traceSteps.length > 0) ? (
          <Text color="gray">(belum ada output — ketik instruksi, /help untuk command)</Text>
        ) : (
          <>
            {visible.map((line) => (
              <Text key={line.id} color={KIND_COLOR[line.kind] || 'white'}>
                {KIND_PREFIX[line.kind] || ''}{line.text}
              </Text>
            ))}
            {/* Streaming assistant (M68): teks mengalir + kursor berkedip-look */}
            {state.streaming && (
              <Text color="white">
                {state.streaming}
                <Text color="cyan">▌</Text>
              </Text>
            )}
            {/* Trace steps (M68): tool call + hasil terkompres */}
            {state.traceSteps && state.traceSteps.length > 0 && (
              <Box flexDirection="column" marginTop={1}>
                <Trace steps={state.traceSteps} />
              </Box>
            )}
          </>
        )}
      </Box>

      {/* Input — WarpBar (M69): border = warna mode, info ringkas di dalam. */}
      <Box
        borderStyle="round"
        borderColor={state.busy ? 'yellow' : state.mode === 'YOLO' ? 'red' : state.mode === 'WELL-WELL' ? 'yellow' : 'green'}
        paddingX={1}
      >
        {state.busy ? (
          <Spinner active label={state.status || 'bekerja...'} color="yellow" />
        ) : (
          <>
            <Text color="gray">{state.provider || state.model} · </Text>
            {state.cwd && <Text color="gray">{shortenCwd(state.cwd)} · </Text>}
            <Text color="cyan">{'> '}</Text>
            <Text>{input}</Text>
            <Text color="gray">▌</Text>
          </>
        )}
      </Box>
    </>
  );

  const footer = (
    <>
      {/* Status bar — v2 (M68) kalau ada data ctx/tally, fallback ke lama */}
      {state.ctxPercent !== undefined || state.toolTally !== undefined || state.evolveQueue !== undefined ? (
        <StatusBar
          state={{
            model: state.model,
            ctxPercent: state.ctxPercent,
            mode: state.mode,
            evolveQueue: state.evolveQueue,
            costUsd: state.costUsd,
            toolTally: state.toolTally,
          }}
        />
      ) : (
        <Box paddingX={1}>
          <Text color="gray">
            {state.busy
              ? `input dikunci${state.provider ? ' · ' + state.provider : ''}`
              : `Enter kirim · Tab lengkapi · Ctrl+C keluar${state.provider ? ' · ' + state.provider : ''}`}
          </Text>
        </Box>
      )}
    </>
  );

  const sidebarData: SidebarState = {
    ...(state.sidebar ?? {}),
    model: state.sidebar?.model ?? state.model,
    evolve: state.sidebar?.evolve ??
      (state.evolveQueue !== undefined ? { queue: state.evolveQueue } : undefined),
  };

  return (
    <Box flexDirection="column">
      {/* Header — ringkas, biar gak wrap di terminal sempit */}
      <Box borderStyle="round" borderColor="cyan" paddingX={1}>
        <Text bold color="cyan">KIANNNNN</Text>
        <Text color="gray"> · </Text>
        <Text color="yellow">{state.model}</Text>
        <Text color="gray"> · #{state.thread} · </Text>
        <Text color="green">{state.mode}</Text>
      </Box>

      {isDesktop ? (
        <Box>
          <Box flexDirection="column" flexGrow={1}>{mainContent}</Box>
          <Sidebar state={sidebarData} width={sidebarWidth} />
        </Box>
      ) : (
        <Box flexDirection="column">{mainContent}</Box>
      )}

      {footer}

      {/* PulseLine (M69): selalu di paling bawah, EKG idle / spinner busy */}
      <Box paddingX={1}>
        <PulseLine
          model={state.model}
          cwd={state.cwd}
          mode={state.mode}
          ctxPercent={state.ctxPercent}
          evolveQueue={state.evolveQueue}
          busy={state.busy}
          busyStatus={state.status}
        />
      </Box>
    </Box>
  );
}

export interface StartShellResult {
  api: ShellApi;
  waitUntilExit: () => Promise<void>;
}

/**
 * Jalankan shell ink. Return API buat push output + tunggu sampai exit.
 *
 * Catatan: apiRef di-set di useEffect (setelah render pertama). Karena itu
 * kita pakai proxy yang antre panggilan sampai api asli siap — biar caller
 * bisa langsung pushLine tanpa nunggu.
 */
/**
 * M80i — Panel picker model. Tampil di area output (ganti chat), gaya Qwen Code:
 * judul, filter, daftar model dengan cursor, dan hint navigasi.
 */
function ModelPickerPanel({
  picker,
  currentProvider,
  currentModel,
}: {
  picker: NonNullable<ShellState['picker']>;
  currentProvider?: string | null;
  currentModel?: string | null;
}): React.ReactElement {
  const q = picker.filter.trim().toLowerCase();
  const filtered = q
    ? picker.items.filter(
        (m) =>
          m.id.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q),
      )
    : picker.items;
  const cur = Math.min(picker.cursor, Math.max(0, filtered.length - 1));
  const start = Math.max(0, Math.min(cur - 4, filtered.length - 10));
  const visible = filtered.slice(start, start + 10);

  return (
    <Box flexDirection="column" paddingX={1}>
      <Box>
        <Text bold color="cyan">
          {picker.title ?? 'Pilih model'}
        </Text>
        <Text color="gray">
          {' '}
          — {filtered.length} model
          {q ? ` (filter: ${picker.filter})` : ''}
        </Text>
      </Box>
      <Text color="gray">
        ↑↓/PgUp PgDn gerak · Enter pilih · Esc batal · ketik buat filter
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {visible.map((m, i) => {
          const realIdx = start + i;
          const active = realIdx === cur;
          const isCur = m.provider === currentProvider && m.id === currentModel;
          return (
            <Text key={`${m.provider}:${m.id}`} color={active ? 'cyan' : undefined}>
              {active ? '❯ ' : '  '}
              <Text color="gray">{m.provider.padEnd(11)}</Text>
              {m.id}
              {m.free ? <Text color="green"> [free]</Text> : null}
              {m.contextLength ? (
                <Text color="gray"> {Math.round(m.contextLength / 1000)}k ctx</Text>
              ) : null}
              {isCur ? <Text color="green"> ← dipakai</Text> : null}
            </Text>
          );
        })}
        {filtered.length === 0 ? (
          <Text color="yellow">Tidak ada model yang cocok dengan filter.</Text>
        ) : null}
      </Box>
    </Box>
  );
}

export function startShell(
  initialState: ShellState,
  onSubmit: (input: string) => void,
  onExit: () => void,
  renderImpl?: (node: React.ReactElement) => any,
  onPickerSelect?: (item: { id: string; provider: string }) => void,
  onPickerCancel?: () => void,
): StartShellResult {
  const apiRef: { current: ShellApi | null } = { current: null };
  const queue: Array<(api: ShellApi) => void> = [];

  const proxy: ShellApi = {
    pushLine: (l) => apiRef.current ? apiRef.current.pushLine(l) : queue.push((a) => a.pushLine(l)),
    setState: (p) => apiRef.current ? apiRef.current.setState(p) : queue.push((a) => a.setState(p)),
    setBusy: (b) => apiRef.current ? apiRef.current.setBusy(b) : queue.push((a) => a.setBusy(b)),
    setStatus: (s) => apiRef.current ? apiRef.current.setStatus(s) : queue.push((a) => a.setStatus(s)),
    clear: () => apiRef.current ? apiRef.current.clear() : queue.push((a) => a.clear()),
    pushTrace: (step) => apiRef.current ? apiRef.current.pushTrace(step) : queue.push((a) => a.pushTrace(step)),
    updateTrace: (id, patch) => apiRef.current ? apiRef.current.updateTrace(id, patch) : queue.push((a) => a.updateTrace(id, patch)),
    streamChunk: (text) => apiRef.current ? apiRef.current.streamChunk(text) : queue.push((a) => a.streamChunk(text)),
    endStream: () => apiRef.current ? apiRef.current.endStream() : queue.push((a) => a.endStream()),
    openPicker: (items, title) => apiRef.current ? apiRef.current.openPicker(items, title) : queue.push((a) => a.openPicker(items, title)),
    setPicker: (patch) => apiRef.current ? apiRef.current.setPicker(patch) : queue.push((a) => a.setPicker(patch)),
    closePicker: () => apiRef.current ? apiRef.current.closePicker() : queue.push((a) => a.closePicker()),
    waitUntilExit: () => Promise.resolve(),
  };

  const doRender = renderImpl || inkRender;
  const instance = doRender(
    <Shell
      initialState={initialState}
      onSubmit={onSubmit}
      onExit={onExit}
      apiRef={apiRef}
      onPickerSelect={onPickerSelect}
      onPickerCancel={onPickerCancel}
    />,
  );

  // Flush antrean begitu api asli siap (setelah render pertama).
  const flush = () => {
    if (apiRef.current) {
      for (const fn of queue) fn(apiRef.current);
      queue.length = 0;
    } else {
      setTimeout(flush, 10);
    }
  };
  setTimeout(flush, 0);

  return {
    api: proxy,
    waitUntilExit: () => instance.waitUntilExit(),
  };
}
