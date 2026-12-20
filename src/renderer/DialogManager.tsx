/** DialogManager.tsx — modal overlay: model picker + approval + ask_user.
 *
 * Terinspirasi DialogManager Qwen Code: modal push bukan inline random.
 * Saat dialog aktif, input utama di-nonaktifkan (Shell mengalihkan keyboard).
 *
 * Picker pakai list radio bernomor + detail panel (Modality / Context Window
 * / Base URL / API Key) — pola Qwen Code ModelDialog. Keyboard tetap
 * ditangani Shell (mode picker), komponen ini murni presentasi.
 */
import React from 'react';
import { Box, Text } from 'ink';
import { DescriptiveRadioButtonSelect, type DescriptiveRadioSelectItem } from './SelectionList.tsx';
import type { PickerState } from './types.ts';

export interface DialogPickerItem {
  id: string;
  provider: string;
  free?: boolean;
  contextLength?: number;
}

const MAX_MODEL_ITEMS_TO_SHOW = 10;
const MODEL_DIALOG_FIXED_ROWS = 14;

function formatContextWindow(size?: number): string {
  if (!size) return '(unknown)';
  return `${size.toLocaleString('en-US')} tokens`;
}

/** Baris detail: label rata kiri 16 kolom + nilai. */
function DetailRow({ label, value }: { label: string; value: React.ReactNode }): React.ReactElement {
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

export function DialogManager({
  picker,
  currentProvider,
  currentModel,
  providerMeta,
  availableHeight,
}: {
  picker?: PickerState | null;
  currentProvider?: string | null;
  currentModel?: string | null;
  providerMeta?: Record<string, { baseUrl?: string; hasKey?: boolean }>;
  availableHeight?: number;
}): React.ReactElement {
  if (!picker) return <></>;

  const q = picker.filter.trim().toLowerCase();
  const filtered: DialogPickerItem[] = q
    ? picker.items.filter(
        (m) => m.id.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q),
      )
    : picker.items;
  const cur = Math.min(picker.cursor, Math.max(0, filtered.length - 1));
  const highlighted = filtered[cur] ?? null;

  const options: Array<DescriptiveRadioSelectItem<DialogPickerItem>> = filtered.map((m) => ({
    key: `${m.provider}:${m.id}`,
    value: m,
    title: (
      <Text>
        <Text color="gray">{m.provider.padEnd(11)}</Text>
        {m.id}
        {m.free ? <Text color="green"> [free]</Text> : null}
        {m.provider === currentProvider && m.id === currentModel ? (
          <Text color="green"> ← dipakai</Text>
        ) : null}
      </Text>
    ),
    description: m.contextLength ? (
      <Text color="gray">{formatContextWindow(m.contextLength)}</Text>
    ) : (
      ''
    ),
  }));

  const hasDescriptions = options.some((o) => {
    const d = o.description;
    return typeof d === 'string' ? d.trim().length > 0 : d != null;
  });
  const rowHeight = hasDescriptions ? 2 : 1;
  const compactDialog =
    availableHeight !== undefined && availableHeight < MODEL_DIALOG_FIXED_ROWS + rowHeight;
  const fixedRows = MODEL_DIALOG_FIXED_ROWS - (compactDialog ? 8 : 0);
  const maxItemsToShow =
    availableHeight === undefined
      ? MAX_MODEL_ITEMS_TO_SHOW
      : Math.max(
          4,
          Math.min(MAX_MODEL_ITEMS_TO_SHOW, Math.floor((availableHeight - fixedRows) / rowHeight)),
        );

  const meta = highlighted ? providerMeta?.[highlighted.provider] : undefined;

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text bold>Select Model</Text>
      <Text color="gray" wrap="truncate">
        {filtered.length} model tersedia. ↑↓ gerak · Enter pilih · Esc batal · ketik buat filter
      </Text>
      <Box marginTop={1} flexDirection="column">
        <DescriptiveRadioButtonSelect<DialogPickerItem>
          key={picker.filter}
          isFocused={true}
          items={options}
          initialIndex={cur}
          controlledIndex={cur}
          showNumbers={true}
          maxItemsToShow={maxItemsToShow}
          onSelect={() => {}}
          onHighlight={() => {}}
        />
      </Box>
      {highlighted && !compactDialog ? (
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
      ) : null}
      {filtered.length === 0 ? (
        <Text color="yellow">Tidak ada model yang cocok dengan filter.</Text>
      ) : null}
    </Box>
  );
}
