/**
 * Trace.tsx — tool-call trace ala "HowToFix" (M68, WS-2).
 *
 * Pola visual: bullet berwarna per tool + hasil terkompres di bawahnya
 * dengan konektor `└`. Output panjang TIDAK pernah di-dump mentah —
 * selalu diringkas jadi 1 baris (counts / exit code / durasi).
 */
import React from 'react';
import { Box, Text } from 'ink';

export interface TraceStep {
  id: number;
  tool: string;          // Read / Bash / Edit / Write / Search ...
  args: string;          // ringkasan argumen (file, cmd, dll)
  summary?: string;      // hasil terkompres 1 baris
  ok?: boolean;          // undefined = masih jalan
  durationMs?: number;
}

const TOOL_COLOR: Record<string, string> = {
  read: 'cyan',
  bash: 'yellow',
  edit: 'magenta',
  write: 'magenta',
  search: 'blue',
  plan: 'green',
  web: 'blue',
};

function toolColor(tool: string): string {
  return TOOL_COLOR[tool.toLowerCase()] ?? 'white';
}

export function TraceLine({ step }: { step: TraceStep }): React.ReactElement {
  const running = step.ok === undefined;
  const icon = running ? '●' : step.ok ? '●' : '✗';
  const color = running ? toolColor(step.tool) : step.ok ? 'green' : 'red';
  const dur = step.durationMs !== undefined ? ` · ${step.durationMs}ms` : '';
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={color}>{icon} </Text>
        <Text bold color={toolColor(step.tool)}>
          {step.tool}
        </Text>
        <Text color="gray">({step.args})</Text>
      </Text>
      {step.summary !== undefined && (
        <Text color={step.ok === false ? 'red' : 'gray'}>
          {'  └ '}
          {step.summary}
          {dur}
        </Text>
      )}
    </Box>
  );
}

export function Trace({ steps }: { steps: TraceStep[] }): React.ReactElement {
  return (
    <Box flexDirection="column" marginTop={0}>
      {steps.map((s) => (
        <TraceLine key={s.id} step={s} />
      ))}
    </Box>
  );
}
