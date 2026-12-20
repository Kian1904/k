/** AppHeader.tsx — header ringkas: brand + model + mode + thread. */
import React from 'react';
import { Box, Text } from 'ink';

export function AppHeader({
  model,
  thread,
  mode,
}: {
  model: string;
  thread: number | string;
  mode: string;
}): React.ReactElement {
  const modeColor = mode === 'YOLO' ? 'red' : mode === 'WELL-WELL' ? 'yellow' : 'green';
  return (
    <Box borderStyle="round" borderColor="#C46A4A" paddingX={1}>
      <Text bold color="#C46A4A">K'</Text>
      <Text color="gray"> · </Text>
      <Text color="yellow">{model}</Text>
      <Text color="gray"> · #{thread} · </Text>
      <Text color={modeColor}>{mode}</Text>
    </Box>
  );
}
