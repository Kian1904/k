/** CommandPalette.tsx — daftar command yang muncul saat input mulai dengan '/'.
 *
 * M108: navigasi pakai ↑↓ (extended keyboard), Tab lengkapi, Enter jalan.
 * Sumber daftar: src/command-registry.js (COMMANDS) — satu sumber.
 */
import React from 'react';
import { Box, Text } from 'ink';

export interface PaletteCommand {
  name: string;
  desc: string;
}

export function CommandPalette({
  items,
  index,
  maxItems = 8,
}: {
  items: PaletteCommand[];
  index: number;
  maxItems?: number;
}): React.ReactElement | null {
  if (!items || items.length === 0) return null;
  const max = Math.max(1, Math.min(maxItems, items.length));
  const start = Math.max(0, Math.min(index - Math.floor(max / 2), items.length - max));
  const slice = items.slice(start, start + max);

  return (
    <Box flexDirection="column" paddingX={1} marginTop={1}>
      <Text color="gray">↑↓ pilih · Tab lengkapi · Enter jalan · Esc batal</Text>
      {slice.map((c, i) => {
        const real = start + i;
        const active = real === index;
        return (
          <Text key={c.name} color={active ? '#C46A4A' : 'gray'}>
            {active ? '▸ ' : '  '}
            {c.name.padEnd(12)} {c.desc}
          </Text>
        );
      })}
    </Box>
  );
}
