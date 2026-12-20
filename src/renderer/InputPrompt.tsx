/** InputPrompt.tsx — input bar dengan WarpBox border. */
import React from 'react';
import { Box, Text } from 'ink';
import { Spinner } from './Spinner.tsx';
import { shortenCwd } from './paths.ts';

export function InputPrompt({
  input,
  busy,
  status,
  mode,
  provider,
  model,
  cwd,
}: {
  input: string;
  busy: boolean;
  status: string;
  mode: string;
  provider?: string;
  model?: string;
  cwd?: string;
}): React.ReactElement {
  const modeColor = mode === 'YOLO' ? 'red' : mode === 'WELL-WELL' ? 'yellow' : 'green';

  return (
    <Box
      borderStyle="round"
      borderColor={busy ? 'yellow' : modeColor}
      paddingX={1}
    >
      {busy ? (
        <Spinner active label={status || 'bekerja...'} color="yellow" />
      ) : (
        <>
          <Text color="gray">{provider || model} · </Text>
          {cwd && <Text color="gray">{shortenCwd(cwd)} · </Text>}
          <Text color="#C46A4A">{'> '}</Text>
          <Text>{input}</Text>
          <Text color="gray">▌</Text>
        </>
      )}
    </Box>
  );
}
