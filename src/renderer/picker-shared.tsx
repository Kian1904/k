/** picker-shared.tsx — komponen bersama antara ModelPicker (standalone) dan DialogManager (inline).
 *
 * DetailRow, formatContextWindow, dialog detail panel.
 * Supaya ga ada duplikasi kode antara dua mode picker.
 */
import React from 'react';
import { Box, Text } from 'ink';

export interface DialogPickerItem {
  id: string;
  provider: string;
  free?: boolean;
  contextLength?: number;
}

/** Format context window: 131072 → "131,072 tokens" */
export function formatContextWindow(size?: number): string {
  if (!size) return '(unknown)';
  return `${size.toLocaleString('en-US')} tokens`;
}

/** Baris detail: label rata kiri 16 kolom + nilai. */
export function DetailRow({
  label,
  value,
}: {
  label: string;
  value: React.ReactNode;
}): React.ReactElement {
  return (
    <Box>
      <Box minWidth={16} flexShrink={0}>
        <Text color="gray">{label}:</Text>
      </Box>
      <Box flexGrow={1} flexDirection="row" flexWrap="wrap">
        <Text>{value}</Text>
      </Box>
    </Box>
  );
}

/** Panel detail untuk item yang di-highlight. */
export function DetailPanel({
  highlighted,
  providerMeta,
  compact,
}: {
  highlighted: DialogPickerItem | null;
  providerMeta?: Record<string, { baseUrl?: string; hasKey?: boolean }>;
  compact?: boolean;
}): React.ReactElement | null {
  if (!highlighted || compact) return null;

  const meta = providerMeta?.[highlighted.provider];

  return (
    <Box marginTop={1} flexDirection="column">
      <Box
        borderStyle="single"
        borderTop
        borderBottom={false}
        borderLeft={false}
        borderRight={false}
        borderColor="gray"
      />
      <DetailRow label="Modality" value="text" />
      <DetailRow label="Context Window" value={formatContextWindow(highlighted.contextLength)} />
      <DetailRow label="Base URL" value={meta?.baseUrl ?? '(default)'} />
      <DetailRow label="API Key" value={meta?.hasKey ? '(set)' : '(not set)'} />
    </Box>
  );
}
