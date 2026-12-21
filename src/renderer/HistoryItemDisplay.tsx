/** HistoryItemDisplay.tsx — bubble user / assistant. */
import React from 'react';
import { Box, Text } from 'ink';
import type { ShellLine } from './types.ts';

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

export function HistoryItemDisplay({ line }: { line: ShellLine }): React.ReactElement {
  const color = KIND_COLOR[line.kind] || 'white';
  const prefix = KIND_PREFIX[line.kind] || '';
  // Rapihin output command: tambah padding antar kind
  const label = line.kind === 'user' ? 'YOU' : line.kind === 'assistant' ? 'KATSUKI' : line.kind.toUpperCase();
  return (
    <Box>
      {line.kind !== 'block' && line.kind !== 'assistant' ? (
        <Text color="gray">[{label}] </Text>
      ) : line.kind === 'assistant' ? (
        <Text color="#C46A4A">{'  '}</Text>
      ) : null}
      <Text color={color} wrap="wrap">{prefix}{line.text}</Text>
    </Box>
  );
}
