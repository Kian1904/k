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
import { DescriptiveRadioButtonSelect, type DescriptiveRadioSelectItem } from './SelectionList.tsx';
import { createNormalizedStdin } from '../core/stdin-normalize.ts';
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
  /** M80i — meta provider untuk detail panel picker (baseUrl, hasKey). */
  providerMeta?: Record<string, { baseUrl?: string; hasKey?: boolean }>;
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
  // M80i — buffer input numerik untuk quick-select (pola Qwen numberInputRef).
  const numBuf = useRef<{ buf: string; at: number }>({ buf: '', at: 0 });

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
      if (isEnterKey(key as { return?: boolean; name?: string })) {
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
      // M80i — numeric quick-select (pola Qwen useSelectionList): ketik "3"
      // → cursor pindah ke item ke-3. Multi-digit: ketik cepat berurutan.
      if (/^[0-9]$/.test(ch) && !key.ctrl && !key.meta) {
        const now = Date.now();
        const prev = numBuf.current;
        const buf = now - prev.at < 700 ? prev.buf + ch : ch;
        numBuf.current = { buf, at: now };
        const target = Number.parseInt(buf, 10) - 1;
        if (target >= 0 && target < filtered.length) {
          setState((s) =>
            s.picker ? { ...s, picker: { ...s.picker, cursor: target } } : s,
          );
        }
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

    if (isEnterKey(key as { return?: boolean; name?: string })) {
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
  // M80j — tinggi terminal bisa undefined/0 (Termux, PTY tanpa winsize).
  // Jangan pakai nilai bodoh: 0_rows → maxItemsToShow = 1 (cuma 1 item
  // keliatan). Fallback aman: 24 baris.
  const rawRows = stdout?.rows ?? 0;
  const termHeight = rawRows > 0 ? rawRows : undefined;
  const isDesktop = termWidth >= DESKTOP_MIN_WIDTH;
  const sidebarWidth = 28;

  const visible = state.lines.slice(-MAX_LINES);
  const mainContent = state.picker ? (
    <ModelPickerPanel
      picker={state.picker}
      currentProvider={state.provider}
      currentModel={state.currentModel}
      providerMeta={state.providerMeta}
      availableHeight={termHeight}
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
 * M80k — normalisasi key Enter.
 *
 * Ink parser (parse-keypress) cuma mengenali `\r` sebagai 'return'.
 * Termux on-screen keyboard (dan banyak terminal Android) mengirim `\n`
 * atau `\r\n` — yang ink parse jadi 'enter' atau string KOSONG. Akibatnya
 * Enter tidak pernah fires di HP: `/model pick` + Enter ga jalan, prompt
 * chat ga submit.
 *
 * Fix: perlakukan semua varian Enter sebagai return.
 */
function isEnterKey(key: { return?: boolean; name?: string }): boolean {
  if (key.return) return true;
  const n = (key as { name?: string }).name;
  return n === 'return' || n === 'enter';
}

/** Baris detail: label rata kiri 16 kolom + nilai (pola Qwen DetailRow). */
function DetailRow({ label, value }: { label: string; value: React.ReactNode }): React.ReactElement {
  return (
    <Box>
      <Box minWidth={16} flexShrink={0}>
        <Text color="gray">{label}:</Text>
      </Box>
      <Box flexGrow={1} flexDirection="row" flexWrap="wrap">
        <Text>{value}</Text>
      </Box>
    </Box>
  );
}

interface ShellPickerItem {
  id: string;
  provider: string;
  free?: boolean;
  contextLength?: number;
}

const MAX_MODEL_ITEMS_TO_SHOW = 10;
// Dialog chrome (pola Qwen MODEL_DIALOG_FIXED_ROWS): border (2) + padding (2)
// + title (1) + hint (1) + gap (1) + detail panel (~5) + footer (2).
const MODEL_DIALOG_FIXED_ROWS = 14;

/**
 * M80i — Panel picker model (pola Qwen Code ModelDialog).
 *
 * List radio bernomor + detail panel (Modality / Context Window / Base URL /
 * API Key). Cursor & filter dikendalikan Shell (mode picker) — panel ini
 * presentasi murni supaya ga rebut stdin.
 */
function ModelPickerPanel({
  picker,
  currentProvider,
  currentModel,
  providerMeta,
  availableHeight,
}: {
  picker: NonNullable<ShellState['picker']>;
  currentProvider?: string | null;
  currentModel?: string | null;
  providerMeta?: Record<string, { baseUrl?: string; hasKey?: boolean }>;
  availableHeight?: number;
}): React.ReactElement {
  const q = picker.filter.trim().toLowerCase();
  const filtered = q
    ? picker.items.filter(
        (m) =>
          m.id.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q),
      )
    : picker.items;
  const cur = Math.min(picker.cursor, Math.max(0, filtered.length - 1));
  const highlighted = filtered[cur] ?? null;

  const options: Array<DescriptiveRadioSelectItem<ShellPickerItem>> = filtered.map((m) => ({
    key: `${m.provider}:${m.id}`,
    value: m,
    title: (
      <Text>
        <Text color="gray">{m.provider.padEnd(11)}</Text>
        {m.id}
        {m.free ? <Text color="green"> [free]</Text> : null}
        {m.provider === currentProvider && m.id === currentModel ? (
          <Text color="green"> ← dipakai</Text>
        ) : null}
      </Text>
    ),
    // Deskripsi hanya kalau ada data (Qwen: MODEL_OPTION_ROW_HEIGHT 1 vs 2 —
    // item tanpa deskripsi cuma 1 baris, hemat tinggi terminal).
    description: m.contextLength ? (
      <Text color="gray">{`${m.contextLength.toLocaleString('en-US')} tokens`}</Text>
    ) : (
      ''
    ),
  }));

  const meta = highlighted ? providerMeta?.[highlighted.provider] : undefined;

  // Batasi tinggi: pola Qwen MODEL_DIALOG_FIXED_ROWS. Dialog pendek → detail
  // panel disembunyikan (compact) + jumlah item dikecilkan.
  const hasDescriptions = options.some((o) => {
    const d = o.description;
    return typeof d === 'string' ? d.trim().length > 0 : d != null;
  });
  const rowHeight = hasDescriptions ? 2 : 1;
  const compactDialog =
    availableHeight !== undefined &&
    availableHeight < MODEL_DIALOG_FIXED_ROWS + rowHeight;
  const fixedRows = MODEL_DIALOG_FIXED_ROWS - (compactDialog ? 8 : 0);
  const maxItemsToShow =
    availableHeight === undefined
      ? MAX_MODEL_ITEMS_TO_SHOW
      : Math.max(
          4,
          Math.min(
            MAX_MODEL_ITEMS_TO_SHOW,
            Math.floor((availableHeight - fixedRows) / rowHeight),
          ),
        );

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text bold>Select Model</Text>
      <Text color="gray" wrap="truncate">
        {filtered.length} model tersedia. ↑↓ gerak · Enter pilih · Esc batal · ketik buat filter
      </Text>
      <Box marginTop={1} flexDirection="column">
        <DescriptiveRadioButtonSelect<ShellPickerItem>
          key={picker.filter}
          isFocused={true}
          items={options}
          initialIndex={cur}
          controlledIndex={cur}
          showNumbers={true}
          maxItemsToShow={maxItemsToShow}
          onSelect={() => {}}
          onHighlight={() => {}}
        />
      </Box>
      {highlighted && !compactDialog ? (
        <Box marginTop={1} flexDirection="column">
          <Box
            borderStyle="single"
            borderTop
            borderBottom={false}
            borderLeft={false}
            borderRight={false}
            borderColor="gray"
          />
          <DetailRow label="Modality" value="text" />
          <DetailRow
            label="Context Window"
            value={
              highlighted.contextLength
                ? `${highlighted.contextLength.toLocaleString('en-US')} tokens`
                : '(unknown)'
            }
          />
          <DetailRow label="Base URL" value={meta?.baseUrl ?? '(default)'} />
          <DetailRow label="API Key" value={meta?.hasKey ? '(set)' : '(not set)'} />
        </Box>
      ) : null}
      {filtered.length === 0 ? (
        <Text color="yellow">Tidak ada model yang cocok dengan filter.</Text>
      ) : null}
    </Box>
  );
}

export function startShell(
  initialState: ShellState,
  onSubmit: (input: string) => void,
  onExit: () => void,
  renderImpl?: (node: React.ReactElement, options?: Record<string, unknown>) => any,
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
  // M80k — normalisasi newline di stdin. Ink parser cuma mengenali `\r`
  // sebagai 'return'; Termux on-screen keyboard kirim `\n`/`\r\n` → Enter
  // ga pernah fires (prompt ga submit, `/model pick` ga jalan).
  const { stream: normalizedStdin } = createNormalizedStdin();
  const instance = doRender(
    <Shell
      initialState={initialState}
      onSubmit={onSubmit}
      onExit={onExit}
      apiRef={apiRef}
      onPickerSelect={onPickerSelect}
      onPickerCancel={onPickerCancel}
    />,
    { stdin: normalizedStdin as unknown as NodeJS.ReadStream },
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
