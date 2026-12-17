// src/renderer/ModelPicker.tsx — Picker model interaktif (M80i).
//
// User: "/model harus showcase SEMUA model yang gw punya, bukan cuma list
// provider. Kalau mau set model → mode interaktif buat pilih, digerakin
// control dari keyboard atau extended keyboard Termux, lalu balik lagi ke
// layar utama."
//
// Navigasi: ↑/↓ (dan PgUp/PgDn, Tab) untuk gerak; Enter pilih; Esc cancel.
// Karena Termux punya tombol fisik (volume = ↑↓), panel ini juga menerima
// input karakter: ketik nama model untuk filter.

import React, { useState, useMemo } from 'react';
import { Box, Text, useInput } from 'ink';
import type { ModelEntry, ProviderCatalog } from '../core/model-catalog.ts';

export interface ModelPickerProps {
  catalogs: ProviderCatalog[];
  currentProvider?: string | null;
  currentModel?: string | null;
  onSelect: (entry: ModelEntry) => void;
  onCancel: () => void;
}

/** Model yang ditampilkan: semua provider digabung, dengan filter. */
export function flattenCatalog(catalogs: ProviderCatalog[]): ModelEntry[] {
  const out: ModelEntry[] = [];
  for (const c of catalogs) {
    for (const m of c.models) out.push({ ...m, provider: c.provider });
  }
  return out;
}

export function ModelPicker({
  catalogs,
  currentProvider,
  currentModel,
  onSelect,
  onCancel,
}: ModelPickerProps) {
  const all = useMemo(() => flattenCatalog(catalogs), [catalogs]);
  const [filter, setFilter] = useState('');
  const [cursor, setCursor] = useState(0);

  const items = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (m) => m.id.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q),
    );
  }, [all, filter]);

  // Kursor selalu valid.
  const idx = Math.min(cursor, Math.max(0, items.length - 1));

  useInput((ch, key) => {
    if (key.escape) {
      onCancel();
      return;
    }
    if (key.return) {
      const picked = items[idx];
      if (picked) onSelect(picked);
      else onCancel();
      return;
    }
    if (key.upArrow || (key.ctrl && ch === 'p')) {
      setCursor(Math.max(0, idx - 1));
      return;
    }
    if (key.downArrow || (key.ctrl && ch === 'n')) {
      setCursor(Math.min(items.length - 1, idx + 1));
      return;
    }
    if (key.pageUp) {
      setCursor(Math.max(0, idx - 5));
      return;
    }
    if (key.pageDown) {
      setCursor(Math.min(items.length - 1, idx + 5));
      return;
    }
    if (key.backspace || key.delete) {
      setFilter((f) => f.slice(0, -1));
      setCursor(0);
      return;
    }
    if (key.tab) {
      setCursor((c) => Math.min(items.length - 1, c + 1));
      return;
    }
    if (ch && !key.ctrl && !key.meta && ch !== ' ') {
      setFilter((f) => f + ch);
      setCursor(0);
    }
  });

  const visible = items.slice(Math.max(0, idx - 6), Math.max(0, idx - 6) + 12);

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text color="cyan" bold>
        Pilih model
      </Text>
      <Text color="gray">
        ↑↓ gerak · Enter pilih · Esc batal · ketik buat filter
      </Text>
      <Text color="gray">
        {items.length} model · filter: {filter || '(none)'}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {visible.map((m) => {
          const realIdx = items.indexOf(m);
          const active = realIdx === idx;
          const isCurrent = m.provider === currentProvider && m.id === currentModel;
          return (
            <Text key={`${m.provider}:${m.id}`} color={active ? 'cyan' : 'white'}>
              {active ? '❯ ' : '  '}
              <Text color="gray">{m.provider.padEnd(10)}</Text>
              {m.id}
              {m.free ? <Text color="green"> [free]</Text> : null}
              {m.contextLength ? <Text color="gray"> {Math.round(m.contextLength / 1000)}k</Text> : null}
              {isCurrent ? <Text color="green"> ← dipakai</Text> : null}
            </Text>
          );
        })}
      </Box>
      {items.length === 0 ? <Text color="yellow">Tidak ada model yang cocok.</Text> : null}
    </Box>
  );
}
