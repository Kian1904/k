/** Footer.tsx — status bar + PulseLine gabungan. */
import React from 'react';
import { Box, Text } from 'ink';
import { StatusBar } from './StatusBar.tsx';
import { PulseLine } from './PulseLine.tsx';

export function Footer({
  model,
  mode,
  cwd,
  ctxPercent,
  ctxUsed,
  ctxLimit,
  evolveQueue,
  busy,
  status,
  costUsd,
  toolTally,
}: {
  model: string;
  mode: string;
  cwd?: string;
  ctxPercent?: number;
  ctxUsed?: number;
  ctxLimit?: number;
  evolveQueue?: number;
  busy?: boolean;
  status?: string;
  costUsd?: number;
  toolTally?: Record<string, number>;
}): React.ReactElement {
  // M110: dedupe — StatusBar udah nampilin model/ctx/mode; PulseLine cuma
  // dirender saat busy (spinner+status) atau kalau StatusBar gak ada.
  const hasStatusBar = ctxPercent !== undefined || toolTally !== undefined || (evolveQueue !== undefined && evolveQueue > 0);
  return (
    <>
      {hasStatusBar ? (
        <StatusBar state={{ model, cwd, ctxPercent, ctxUsed, ctxLimit, mode, evolveQueue, costUsd, toolTally }} />
      ) : (
        <Box paddingX={1}>
          <Text color="gray" wrap="truncate-end">
            {busy
              ? `⏳ ${status || 'bekerja...'}${model ? ' · ' + model : ''}`
              : `⏎ Enter kirim · ⇥ Tab lengkapi · ⌃C keluar${model ? ' · ' + model : ''}`}
          </Text>
        </Box>
      )}
      {(busy || !hasStatusBar) && (
        <Box paddingX={1}>
          <PulseLine
            model={model}
            cwd={cwd}
            mode={mode}
            ctxPercent={ctxPercent}
            evolveQueue={evolveQueue}
            busy={busy}
            busyStatus={status}
          />
        </Box>
      )}
    </>
  );
}
