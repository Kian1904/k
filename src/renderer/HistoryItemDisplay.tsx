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
  return (
    <Text color={KIND_COLOR[line.kind] || 'white'}>
      {KIND_PREFIX[line.kind] || ''}{line.text}
    </Text>
  );
}
