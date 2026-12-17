/**
 * src/renderer/ModelPicker.tsx — Picker model KIAN (pola Qwen Code ModelDialog).
 *
 * Diadaptasi dari `packages/cli/src/ui/components/ModelDialog.tsx`
 * (QwenLM/qwen-code, Apache-2.0, Copyright 2025 Google LLC).
 *
 * Yang ditiru:
 *   - Judul "Select Model" + hint jumlah model.
 *   - List radio bernomor (DescriptiveRadioButtonSelect) dengan window scroll.
 *   - Detail panel di bawah: Modality / Context Window / Base URL / API Key.
 *
 * Yang disesuaikan: model diambil dari katalog provider KIAN (live API +
 * config), model terlarang (blacklist) tidak pernah ditampilkan.
 */

import React, { useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { DescriptiveRadioButtonSelect, type DescriptiveRadioSelectItem } from './SelectionList.tsx';
import type { ModelEntry, ProviderCatalog } from '../core/model-catalog.ts';

export interface ModelPickerProps {
  catalogs: ProviderCatalog[];
  currentProvider?: string | null;
  currentModel?: string | null;
  onSelect: (entry: ModelEntry) => void;
  onCancel: () => void;
  /** Tinggi terminal (baris) — untuk memangkas dialog kalau layar pendek. */
  availableHeight?: number;
}

/** Semua model dalam satu list (provider digabung). */
export function flattenCatalog(catalogs: ProviderCatalog[]): ModelEntry[] {
  const out: ModelEntry[] = [];
  for (const c of catalogs) {
    for (const m of c.models) out.push({ ...m, provider: c.provider });
  }
  return out;
}

/** Format ctx: 1.048.576 tokens (pola Qwen formatContextWindow). */
export function formatContextWindow(size?: number): string {
  if (!size) return '(unknown)';
  return `${size.toLocaleString('en-US')} tokens`;
}

/** Format modality (Qwen: text-only / image+text). */
export function formatModalities(): string {
  return 'text';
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

const MAX_MODEL_ITEMS_TO_SHOW = 10;
// Dialog chrome (pola Qwen MODEL_DIALOG_FIXED_ROWS).
const MODEL_DIALOG_FIXED_ROWS = 14;

export function ModelPicker({
  catalogs,
  currentProvider,
  currentModel,
  onSelect,
  onCancel,
  availableHeight,
}: ModelPickerProps): React.ReactElement {
  const [filter, setFilter] = useState('');
  const [cursor, setCursor] = useState(0);

  const all = useMemo(() => flattenCatalog(catalogs), [catalogs]);

  const items = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (m) => m.id.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q),
    );
  }, [all, filter]);

  const options: Array<DescriptiveRadioSelectItem<ModelEntry>> = useMemo(
    () =>
      items.map((m) => ({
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
        // Tanpa deskripsi → item cuma 1 baris (pola Qwen MODEL_OPTION_ROW_HEIGHT).
        description: m.contextLength ? (
          <Text color="gray">{formatContextWindow(m.contextLength)}</Text>
        ) : (
          ''
        ),
      })),
    [items, currentProvider, currentModel],
  );

  const cur = Math.min(cursor, Math.max(0, options.length - 1));
  const highlighted = options[cur]?.value ?? null;

  // Batasi tinggi dialog (pola Qwen MODEL_DIALOG_FIXED_ROWS).
  const hasDescriptions = options.some((o) => {
    const d = o.description;
    return typeof d === 'string' ? d.trim().length > 0 : d != null;
  });
  const rowHeight = hasDescriptions ? 2 : 1;

  // Keyboard standalone. Dalam TUI utama, Shell yang handle input (mode picker).
  useInput((ch, key) => {
    if (key.escape) {
      onCancel();
      return;
    }
    if (key.return) {
      if (highlighted) onSelect(highlighted);
      else onCancel();
      return;
    }
    if (key.upArrow) {
      setCursor(Math.max(0, cur - 1));
      return;
    }
    if (key.downArrow) {
      setCursor(Math.min(options.length - 1, cur + 1));
      return;
    }
    if (key.backspace || key.delete) {
      setFilter((f) => f.slice(0, -1));
      return;
    }
    if (ch && !key.ctrl && !key.meta && ch !== ' ') {
      setFilter((f) => f + ch);
      setCursor(0);
    }
  });

  const compactDialog =
    availableHeight !== undefined && availableHeight < MODEL_DIALOG_FIXED_ROWS + rowHeight;
  const fixedRows = MODEL_DIALOG_FIXED_ROWS - (compactDialog ? 8 : 0);
  const maxItemsToShow =
    availableHeight === undefined
      ? MAX_MODEL_ITEMS_TO_SHOW
      : Math.max(
          1,
          Math.min(
            MAX_MODEL_ITEMS_TO_SHOW,
            Math.floor((availableHeight - fixedRows) / rowHeight),
          ),
        );

  const providerBase = (pid: string) =>
    catalogs.find((c) => c.provider === pid)?.baseUrl ?? '(default)';
  const providerHasKey = (pid: string) =>
    catalogs.find((c) => c.provider === pid)?.hasKey ?? false;

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text bold>Select Model</Text>
      <Text color="gray" wrap="truncate">
        {options.length} model tersedia. ↑↓ gerak · Enter pilih · Esc batal · ketik buat filter
      </Text>
      <Box marginTop={1} flexDirection="column">
        <DescriptiveRadioButtonSelect<ModelEntry>
          key={filter}
          isFocused={true}
          items={options}
          initialIndex={cur}
          onSelect={(m) => onSelect(m)}
          onHighlight={(m) => {
            const idx = options.findIndex((o) => o.key === `${m.provider}:${m.id}`);
            if (idx >= 0) setCursor(idx);
          }}
          showNumbers={true}
          maxItemsToShow={maxItemsToShow}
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
          <DetailRow label="Modality" value={formatModalities()} />
          <DetailRow
            label="Context Window"
            value={formatContextWindow(highlighted.contextLength)}
          />
          <DetailRow label="Base URL" value={providerBase(highlighted.provider)} />
          <DetailRow
            label="API Key"
            value={providerHasKey(highlighted.provider) ? '(set)' : '(not set)'}
          />
        </Box>
      ) : null}
    </Box>
  );
}
