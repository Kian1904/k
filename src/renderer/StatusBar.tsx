/**
 * StatusBar.tsx — footer 2 baris ala mobile-first TUI (M68, WS-2).
 *
 * Baris 1: model + ctx bar + mode + evolve queue + cost.
 * Baris 2: tool tally sesi berjalan.
 * Desktop variant (single bar) menyusul di integrasi Shell.
 */
import React from 'react';
import { Box, Text } from 'ink';

export interface StatusBarState {
  model: string;
  cwd?: string;
  ctxPercent?: number;     // 0–100
  ctxUsed?: number;        // token terpakai di context (live)
  ctxLimit?: number;       // context window model (token)
  mode?: string;           // SAFE / WELL-WELL / YOLO
  evolveQueue?: number;    // jumlah note yang nunggu evolve pass
  costUsd?: number;
  toolTally?: Record<string, number>; // { Read: 2, Bash: 1 }
}

function ctxBar(pct: number): string {
  const filled = Math.round(pct / 10);
  return '▓'.repeat(filled) + '░'.repeat(10 - filled);
}

export { ctxBar };

/** Format token ringkas: 131072 → 131.1k, 1048576 → 1.0M. */
export function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function StatusBar({ state }: { state: StatusBarState }): React.ReactElement {
  const ctx = state.ctxPercent ?? 0;
  const ctxColor = ctx >= 80 ? 'red' : ctx >= 55 ? 'yellow' : 'green';
  const usage =
    state.ctxUsed !== undefined && state.ctxLimit !== undefined
      ? ` · ${fmtTokens(state.ctxUsed)}/${fmtTokens(state.ctxLimit)}`
      : '';
  const tally = Object.entries(state.toolTally ?? {});
  const tallyText = tally.length
    ? tally.map(([t, n]) => `${t}×${n}`).join(' · ')
    : '';
  const cost =
    state.costUsd !== undefined && state.costUsd > 0
      ? ` · $${state.costUsd.toFixed(4)}`
      : '';
  const evolve =
    state.evolveQueue !== undefined && state.evolveQueue > 0
      ? ` · evolve: ${state.evolveQueue} pending`
      : '';
  return (
    <Box flexDirection="column" borderTop>
      <Text>
        <Text color="cyan">kian</Text>
        <Text color="gray"> [</Text>
        <Text color="green">{state.model}</Text>
        <Text color="gray">] </Text>
        {state.cwd && <Text color="gray">{state.cwd} · </Text>}
        <Text color={ctxColor}>
          {ctxBar(ctx)} {ctx}%
        </Text>
        {usage && <Text color="gray">{usage}</Text>}
        {state.mode && (
          <>
            <Text color="gray"> · </Text>
            <Text color="magenta">{state.mode}</Text>
          </>
        )}
        {evolve && <Text color="yellow">{evolve}</Text>}
        {cost && <Text color="gray">{cost}</Text>}
      </Text>
      {tallyText && <Text color="gray">✓ {tallyText}</Text>}
    </Box>
  );
}
