/**
 * Shell.tsx — Connector utama TUI K'.
 *
 * Setelah split komponen: import AppHeader, MainContent, InputPrompt, Footer,
 * DialogManager. Keyboard (useInput) tetap di sini karena state dan API
 * Shell mutlak perlu satu sumber.
 *
 * Warna terracotta (#C46A4A) sebagai aksen utama (taste skill Kian).
 */
import React, { useState, useEffect, useRef } from 'react';
import { Box, Text, useInput, useApp, render as inkRender, useStdout } from 'ink';
import { AppHeader } from './AppHeader.tsx';
import { MainContent } from './MainContent.tsx';
import { InputPrompt } from './InputPrompt.tsx';
import { Footer } from './Footer.tsx';
import { DialogManager } from './DialogManager.tsx';
import { Sidebar } from './Sidebar.tsx';
import { createNormalizedStdin } from '../core/stdin-normalize.ts';
import { PickerPanel } from './PickerPanel.tsx';
import { CommandPalette } from './CommandPalette.tsx';
import { COMMANDS } from '../command-registry.js';
import type { ShellLine, ShellState, ShellApi, TraceStep, SidebarState } from './types.ts';

export const DESKTOP_MIN_WIDTH = 100;

// M108: command yang butuh argumen — palette nambahin spasi setelah nama.
const PALETTE_ARG_COMMANDS = new Set(['/plan', '/squad']);

const MAX_LINES = 200;
const MAX_TRACE = 40;

function isEnterKey(key: { return?: boolean; name?: string }): boolean {
  if (key.return) return true;
  const n = (key as { name?: string }).name;
  return n === 'return' || n === 'enter';
}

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
  onPickerSelect?: (item: { id: string; provider: string }) => void;
  onPickerCancel?: () => void;
}): React.ReactElement {
  const [state, setState] = useState<ShellState>(initialState);
  const [input, setInput] = useState('');
  // M108: index terpilih di command palette (saat input mulai '/').
  const [paletteIdx, setPaletteIdx] = useState(0);
  const { exit } = useApp();
  const nextId = useRef(1);
  const traceId = useRef(1);
  const streamBuf = useRef('');
  // M110: throttle stream → setState per token bikin Ink repaint tiap token
  // (di Termux = kedap-kedip). Batch dulu, flush tiap ~60ms.
  const streamTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const STREAM_FLUSH_MS = 60;
  // M110: batch pushLine — output panjang (grep 60 baris) dulu = 60 setState
  // berturut-turut = 60 repaint. Sekarang ditampung, flush 16ms sekali.
  const lineQueue = useRef<Array<ShellLine>>([]);
  const lineTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const numBuf = useRef<{ buf: string; at: number }>({ buf: '', at: 0 });

  // Expose API ke caller (repl.js)
  useEffect(() => {
    apiRef.current = {
      pushLine(line) {
        lineQueue.current.push({ ...line, id: nextId.current++ });
        if (lineTimer.current) return;
        lineTimer.current = setTimeout(() => {
          lineTimer.current = null;
          const batch = lineQueue.current.splice(0);
          if (batch.length === 0) return;
          setState((s) => {
            const lines = [...s.lines, ...batch];
            return { ...s, lines: lines.length > MAX_LINES ? lines.slice(-MAX_LINES) : lines };
          });
        }, 16);
      },
      setState(patch) { setState((s) => ({ ...s, ...patch })); },
      setBusy(busy) { setState((s) => ({ ...s, busy })); },
      setStatus(status) { setState((s) => ({ ...s, status })); },
      clear() { lineQueue.current = []; setState((s) => ({ ...s, lines: [] })); },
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
        if (streamTimer.current) return; // sudah ada flush terjadwal
        streamTimer.current = setTimeout(() => {
          streamTimer.current = null;
          setState((s) => ({ ...s, streaming: streamBuf.current }));
        }, STREAM_FLUSH_MS);
      },
      endStream() {
        if (streamTimer.current) {
          clearTimeout(streamTimer.current);
          streamTimer.current = null;
        }
        // M110: flush antrean line dulu biar urutan output gak ketuker.
        if (lineTimer.current) { clearTimeout(lineTimer.current); lineTimer.current = null; }
        const pendingLines = lineQueue.current.splice(0);
        const text = streamBuf.current;
        streamBuf.current = '';
        setState((s) => {
          const base = pendingLines.length ? [...s.lines, ...pendingLines] : s.lines;
          if (!text) return { ...s, streaming: null, lines: base.length > MAX_LINES ? base.slice(-MAX_LINES) : base };
          const lines = [...base, { id: nextId.current++, kind: 'assistant' as const, text }];
          return { ...s, streaming: null, lines: lines.length > MAX_LINES ? lines.slice(-MAX_LINES) : lines };
        });
      },
      openPicker(items, title) {
        setState((s) => ({ ...s, picker: { items, cursor: 0, filter: '', title: title ?? 'Pilih model' }, lines: [] }));
      },
      setPicker(patch) {
        setState((s) => (s.picker ? { ...s, picker: { ...s.picker, ...patch } } : s));
      },
      closePicker() { setState((s) => ({ ...s, picker: null })); },
      setAwaitingInput(on) { setState((s) => ({ ...s, awaitingInput: on })); },
      waitUntilExit: () => Promise.resolve(),
    };
    return () => {
      if (streamTimer.current) { clearTimeout(streamTimer.current); streamTimer.current = null; }
      if (lineTimer.current) { clearTimeout(lineTimer.current); lineTimer.current = null; }
      apiRef.current = null;
    };
  }, [apiRef]);

  // M108: daftar command yang cocok dengan prefix input ('/').
  const paletteItems = !state.busy && input.startsWith('/')
    ? COMMANDS.filter((c) => c.name.toLowerCase().startsWith(input.trim().toLowerCase()))
    : [];
  const paletteIndex = Math.min(paletteIdx, Math.max(0, paletteItems.length - 1));

  useInput((ch, key) => {
    // MODE PICKER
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
        setState((s) => (s.picker ? { ...s, picker: { ...s.picker, cursor: Math.max(0, cur - 1) } } : s));
        return;
      }
      if (key.downArrow || (key.ctrl && ch === 'n')) {
        setState((s) =>
          s.picker ? { ...s, picker: { ...s.picker, cursor: Math.min(filtered.length - 1, cur + 1) } } : s,
        );
        return;
      }
      if (key.pageUp) { setState((s) => (s.picker ? { ...s, picker: { ...s.picker, cursor: Math.max(0, cur - 5) } } : s)); return; }
      if (key.pageDown) { setState((s) => (s.picker ? { ...s, picker: { ...s.picker, cursor: Math.min(filtered.length - 1, cur + 5) } } : s)); return; }
      if (key.backspace || key.delete) {
        setState((s) => (s.picker ? { ...s, picker: { ...s.picker, filter: s.picker.filter.slice(0, -1) } } : s));
        return;
      }
      if (/^[0-9]$/.test(ch) && !key.ctrl && !key.meta) {
        const now = Date.now();
        const prev = numBuf.current;
        const buf = now - prev.at < 700 ? prev.buf + ch : ch;
        numBuf.current = { buf, at: now };
        const target = Number.parseInt(buf, 10) - 1;
        if (target >= 0 && target < filtered.length) {
          setState((s) => (s.picker ? { ...s, picker: { ...s.picker, cursor: target } } : s));
        }
        return;
      }
      if (ch && !key.ctrl && !key.meta && ch !== ' ') {
        setState((s) => (s.picker ? { ...s, picker: { ...s.picker, filter: s.picker.filter + ch, cursor: 0 } } : s));
      }
      return;
    }

    // M108: COMMAND PALETTE — input mulai '/' → daftar command bisa dipilih
    // dengan ↑↓ / Tab / Enter (ga perlu hafal & ngetik penuh).
    if (paletteItems.length > 0) {
      const idx = paletteIndex;
      if (key.upArrow) { setPaletteIdx(Math.max(0, idx - 1)); return; }
      if (key.downArrow) { setPaletteIdx(Math.min(paletteItems.length - 1, idx + 1)); return; }
      if (key.escape) { setInput(''); setPaletteIdx(0); return; }
      if (key.tab) {
        const chosen = paletteItems[idx].name;
        setInput(chosen + (PALETTE_ARG_COMMANDS.has(chosen) ? ' ' : ''));
        setPaletteIdx(0);
        return;
      }
      if (isEnterKey(key as { return?: boolean; name?: string })) {
        const chosen = paletteItems[idx].name;
        if (input.trim() === chosen) {
          setInput('');
          setPaletteIdx(0);
          onSubmit(chosen);
        } else {
          setInput(chosen + (PALETTE_ARG_COMMANDS.has(chosen) ? ' ' : ''));
          setPaletteIdx(0);
        }
        return;
      }
    }

    // M103: busy mengunci input — KECUALI ada pertanyaan approval/ask_user
    // yang nunggu jawaban (awaitingInput). Sebelumnya approval di tengah task
    // ga bisa dijawab sama sekali.
    if (state.busy && !state.awaitingInput) return;

    if (isEnterKey(key as { return?: boolean; name?: string })) {
      const value = input.trim();
      setInput('');
      if (value) onSubmit(value);
      return;
    }
    if (key.ctrl && ch === 'c') { onExit(); exit(); return; }
    if (key.backspace || key.delete) { setInput((v) => v.slice(0, -1)); return; }
    if (key.tab) {
      if (input.startsWith('/')) {
        // M110 fix: TAB completion ambil dari command-registry.js (sumber tunggal),
        // bukan list hardcoded 10 command yang masih nyebut /connect.
        const cmds = COMMANDS.map((c) => c.name);
        const match = cmds.find((c) => c.startsWith(input) && c !== input);
        if (match) setInput(match);
      }
      return;
    }
    if (ch && !key.ctrl && !key.meta) { setInput((v) => v + ch); }
  });

  const { stdout } = useStdout();
  const termWidth = stdout?.columns ?? 80;
  const rawRows = stdout?.rows ?? 0;
  const termHeight = rawRows > 0 ? rawRows : undefined;
  const isDesktop = termWidth >= DESKTOP_MIN_WIDTH;
  const sidebarWidth = 28;

  const mainContent = state.picker ? (
    <PickerPanel
      picker={state.picker}
      currentProvider={state.provider}
      currentModel={state.currentModel}
      providerMeta={state.providerMeta}
      availableHeight={termHeight}
    />
  ) : (
    <>
      <MainContent
        lines={state.lines}
        streaming={state.streaming}
        traceSteps={state.traceSteps}
        maxRows={termHeight ? Math.max(4, termHeight - 11) : undefined}
        maxCols={Math.max(30, termWidth - 6)}
      />
      <CommandPalette items={paletteItems} index={paletteIndex} />
      <InputPrompt
        input={input}
        busy={state.busy}
        awaitingInput={state.awaitingInput}
        status={state.status}
        mode={state.mode}
        provider={state.provider}
        model={state.model}
        cwd={state.cwd}
      />
    </>
  );

  const sidebarData: SidebarState = {
    ...(state.sidebar ?? {}),
    model: state.sidebar?.model ?? state.model,
    evolve: state.sidebar?.evolve ??
      (state.evolveQueue !== undefined ? { queue: state.evolveQueue } : undefined),
  };

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="#C46A4A" paddingX={0}>
      <AppHeader model={state.model} thread={state.thread} mode={state.mode} />

      {isDesktop ? (
        <Box>
          <Box flexDirection="column" flexGrow={1} marginTop={1}>{mainContent}</Box>
          <Sidebar state={sidebarData} width={sidebarWidth} />
        </Box>
      ) : (
        <Box flexDirection="column" marginTop={1}>{mainContent}</Box>
      )}

      <Box marginTop={1}>
        <Footer
          model={state.model}
          mode={state.mode}
          cwd={state.cwd}
          ctxPercent={state.ctxPercent}
          ctxUsed={state.ctxUsed}
          ctxLimit={state.ctxLimit}
          evolveQueue={state.evolveQueue}
          busy={state.busy}
          status={state.status}
          costUsd={state.costUsd}
          toolTally={state.toolTally}
        />
      </Box>
    </Box>
  );
}

export interface StartShellResult {
  api: ShellApi;
  waitUntilExit: () => Promise<void>;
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
    pushLine: (l) => (apiRef.current ? apiRef.current.pushLine(l) : queue.push((a) => a.pushLine(l))),
    setState: (p) => (apiRef.current ? apiRef.current.setState(p) : queue.push((a) => a.setState(p))),
    setBusy: (b) => (apiRef.current ? apiRef.current.setBusy(b) : queue.push((a) => a.setBusy(b))),
    setStatus: (s) => (apiRef.current ? apiRef.current.setStatus(s) : queue.push((a) => a.setStatus(s))),
    clear: () => (apiRef.current ? apiRef.current.clear() : queue.push((a) => a.clear())),
    pushTrace: (step) => (apiRef.current ? apiRef.current.pushTrace(step) : queue.push((a) => a.pushTrace(step))),
    updateTrace: (id, patch) => (apiRef.current ? apiRef.current.updateTrace(id, patch) : queue.push((a) => a.updateTrace(id, patch))),
    streamChunk: (text) => (apiRef.current ? apiRef.current.streamChunk(text) : queue.push((a) => a.streamChunk(text))),
    endStream: () => (apiRef.current ? apiRef.current.endStream() : queue.push((a) => a.endStream())),
    openPicker: (items, title) => (apiRef.current ? apiRef.current.openPicker(items, title) : queue.push((a) => a.openPicker(items, title))),
    setPicker: (patch) => (apiRef.current ? apiRef.current.setPicker(patch) : queue.push((a) => a.setPicker(patch))),
    closePicker: () => (apiRef.current ? apiRef.current.closePicker() : queue.push((a) => a.closePicker())),
    setAwaitingInput: (on) => (apiRef.current ? apiRef.current.setAwaitingInput(on) : queue.push((a) => a.setAwaitingInput(on))),
    waitUntilExit: () => Promise.resolve(),
  };

  const doRender = renderImpl || inkRender;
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

  const flush = () => {
    if (apiRef.current) { for (const fn of queue) fn(apiRef.current); queue.length = 0; }
    else setTimeout(flush, 10);
  };
  setTimeout(flush, 0);

  return { api: proxy, waitUntilExit: () => instance.waitUntilExit() };
}
