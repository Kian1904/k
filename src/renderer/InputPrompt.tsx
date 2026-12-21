/** InputPrompt.tsx — input bar dengan WarpBox border. */
import React from 'react';
import { Box, Text } from 'ink';
import { Spinner } from './Spinner.tsx';
import { shortenCwd } from './paths.ts';

export function InputPrompt({
  input,
  busy,
  awaitingInput,
  status,
  mode,
  provider,
  model,
  cwd,
}: {
  input: string;
  busy: boolean;
  awaitingInput?: boolean;
  status: string;
  mode: string;
  provider?: string;
  model?: string;
  cwd?: string;
}): React.ReactElement {
  const modeColor = mode === 'YOLO' ? 'red' : mode === 'WELL-WELL' ? 'yellow' : 'green';
  // M103: saat nunggu jawaban approval/ask_user, input dibuka walau task busy.
  const showSpinner = busy && !awaitingInput;

  return (
    <Box
      borderStyle="round"
      borderColor={showSpinner ? 'yellow' : modeColor}
      paddingX={1}
      marginTop={1}
    >
      {showSpinner ? (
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
