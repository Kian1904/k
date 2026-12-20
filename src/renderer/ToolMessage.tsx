/** ToolMessage.tsx — tool trace card (ex Trace.tsx + diperluas). */
import React from 'react';
import { Box, Text } from 'ink';
import type { TraceStep } from './types.ts';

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

export function ToolTraceLine({ step }: { step: TraceStep }): React.ReactElement {
  const running = step.ok === undefined;
  const icon = running ? '●' : step.ok ? '●' : '✗';
  const color = running ? toolColor(step.tool) : step.ok ? 'green' : 'red';
  const dur = step.durationMs !== undefined ? ` · ${step.durationMs}ms` : '';
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={color}>{icon} </Text>
        <Text bold color={toolColor(step.tool)}>{step.tool}</Text>
        <Text color="gray">({step.args})</Text>
      </Text>
      {step.summary !== undefined && (
        <Text color={step.ok === false ? 'red' : 'gray'}>
          {'  └ '}{step.summary}{dur}
        </Text>
      )}
    </Box>
  );
}

export function ToolTrace({ steps }: { steps: TraceStep[] }): React.ReactElement {
  if (!steps || steps.length === 0) return <></>;
  return (
    <Box flexDirection="column" marginTop={1}>
      {steps.map((s) => (
        <ToolTraceLine key={s.id} step={s} />
      ))}
    </Box>
  );
}
