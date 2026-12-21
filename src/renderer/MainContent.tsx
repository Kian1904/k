/** MainContent.tsx — scrollable history + streaming + tool trace. */
import React from 'react';
import { Box, Text } from 'ink';
import type { ShellLine, TraceStep } from './types.ts';
import { HistoryItemDisplay } from './HistoryItemDisplay.tsx';
import { ToolTrace } from './ToolMessage.tsx';

const MAX_LINES = 200;

export function MainContent({
  lines,
  streaming,
  traceSteps,
}: {
  lines: ShellLine[];
  streaming?: string | null;
  traceSteps?: TraceStep[];
}): React.ReactElement {
  const visible = lines.slice(-MAX_LINES);

  if (visible.length === 0 && !streaming && !(traceSteps && traceSteps.length > 0)) {
    return (
      <Box paddingX={1} minHeight={6}>
        <Text color="gray">(belum ada output — ketik instruksi, /help untuk command)</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" paddingX={1} minHeight={6}>
      {visible.map((line) => (
        <Box key={line.id} marginBottom={line.kind === 'user' || line.kind === 'assistant' ? 1 : 0}>
          <HistoryItemDisplay line={line} />
        </Box>
      ))}
      {streaming && (
        <Text color="white">
          {streaming}<Text color="#C46A4A">▌</Text>
        </Text>
      )}
      <ToolTrace steps={traceSteps ?? []} />
    </Box>
  );
}
