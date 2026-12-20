/** DialogManager.tsx — modal overlay: model picker + approval + ask_user.
 *
 * Terinspirasi DialogManager Qwen Code: modal push bukan inline random.
 * Saat dialog aktif, input utama di-nonaktifkan (Shell mengalihkan keyboard).
 */
import React from 'react';
import { Box, Text } from 'ink';
import type { PickerState } from './types.ts';

export function DialogManager({
  picker,
  currentProvider,
  currentModel,
}: {
  picker?: PickerState | null;
  currentProvider?: string | null;
  currentModel?: string | null;
}): React.ReactElement {
  if (!picker) return <></>;

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text bold>Select Model</Text>
      <Text color="gray" wrap="truncate">
        {picker.items.length} model tersedia.
        ↑↓ gerak · Enter pilih · Esc batal · ketik buat filter
      </Text>
      <Box marginTop={1} flexDirection="column">
        {picker.items.map((m, i) => {
          const q = picker.filter.trim().toLowerCase();
          if (q && !m.id.toLowerCase().includes(q) && !m.provider.toLowerCase().includes(q)) return null;
          const sel = i === picker.cursor;
          return (
            <Text key={`${m.provider}:${m.id}`}>
              <Text color={sel ? 'green' : 'gray'}>{sel ? '›' : ' '} </Text>
              <Text color="gray">{m.provider.padEnd(11)}</Text>
              <Text color={sel ? 'green' : 'white'}>{m.id}</Text>
              {m.free && <Text color="green"> [free]</Text>}
              {m.provider === currentProvider && m.id === currentModel && (
                <Text color="green"> ← dipakai</Text>
              )}
            </Text>
          );
        })}
      </Box>
      {picker.items.length === 0 && (
        <Text color="yellow">Tidak ada model yang cocok dengan filter.</Text>
      )}
    </Box>
  );
}
