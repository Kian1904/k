/**
 * DiffBlock.tsx — diff inline +/− (M68, WS-2).
 *
 * Terima unified-hunk sederhana (output diff.js/core-go diffutil:
 * `@@ -a,b +c,d @@` + baris ` `/`+`/`-`) dan render dengan warna.
 * Baris context ` ` abu-abu, add hijau, del merah. Hunk header diredam.
 */
import React from 'react';
import { Box, Text } from 'ink';

export interface DiffLine {
  type: 'add' | 'del' | 'ctx' | 'hunk';
  text: string;
}

export function parseDiffLines(diffText: string): DiffLine[] {
  const out: DiffLine[] = [];
  for (const raw of diffText.split('\n')) {
    if (raw.startsWith('@@')) out.push({ type: 'hunk', text: raw });
    else if (raw.startsWith('+')) out.push({ type: 'add', text: raw });
    else if (raw.startsWith('-')) out.push({ type: 'del', text: raw });
    else out.push({ type: 'ctx', text: raw });
  }
  return out;
}

const LINE_COLOR: Record<DiffLine['type'], string | undefined> = {
  add: 'green',
  del: 'red',
  ctx: 'gray',
  hunk: 'cyan',
};

export function DiffBlock({
  diffText,
  maxLines = 16,
}: {
  diffText: string;
  maxLines?: number;
}): React.ReactElement {
  const lines = parseDiffLines(diffText);
  const shown = lines.slice(0, maxLines);
  const hidden = lines.length - shown.length;
  return (
    <Box flexDirection="column" paddingLeft={2}>
      {shown.map((l, i) => (
        <Text key={i} color={LINE_COLOR[l.type]} dimColor={l.type === 'ctx' || l.type === 'hunk'}>
          {l.text}
        </Text>
      ))}
      {hidden > 0 && <Text color="gray">  … +{hidden} baris</Text>}
    </Box>
  );
}
