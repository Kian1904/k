/**
 * src/renderer/SelectionList.tsx — Base list selectable (pola Qwen Code).
 *
 * Diadaptasi dari `packages/cli/src/ui/components/shared/BaseSelectionList.tsx`
 * (QwenLM/qwen-code, Apache-2.0, Copyright 2025 Google LLC) — Copyright 2025 Google LLC
 * Diadaptasi: list radio + nomor + scrolling window, tanpa mouse tracking.
 *
 * Perbedaan dari Qwen:
 *   - Tanpa `useKeypress` (pakai `useInput` Ink) → lebih sederhana.
 *   - Numeric quick-select (ketik "3" → langsung pindah ke item ke-3) ikut.
 *   - onHighlight dipanggil saat cursor berubah (untuk detail panel).
 */

import React, { useEffect, useState } from 'react';
import { Box, Text } from 'ink';

export interface SelectionListItem<T> {
  key: string;
  value: T;
  disabled?: boolean;
}

export interface RenderItemContext {
  isSelected: boolean;
  titleColor: string;
  numberColor: string;
}

/** Offset scroll supaya item aktif selalu keliatan. */
export function getScrollOffsetForIndex(
  activeIndex: number,
  itemCount: number,
  maxItemsToShow: number,
): number {
  return Math.max(0, Math.min(activeIndex - maxItemsToShow + 1, itemCount - maxItemsToShow));
}

export interface BaseSelectionListProps<T, TItem extends SelectionListItem<T> = SelectionListItem<T>> {
  items: TItem[];
  initialIndex?: number;
  /** Index terkontrol (dipakai Shell mode picker) — kalau di-set, list mengikuti. */
  controlledIndex?: number;
  onSelect: (value: T) => void;
  onHighlight?: (value: T) => void;
  isFocused?: boolean;
  showNumbers?: boolean;
  /** Maksimal item yang tampil sekaligus. */
  maxItemsToShow?: number;
  /** Gap (baris) antar item. */
  itemGap?: number;
  renderItem: (item: TItem, context: RenderItemContext) => React.ReactNode;
}

/**
 * List radio: cursor '›', nomor urut, window scrolling.
 * Keyboard ditangani oleh pemanggil (Shell) — komponen ini murni presentasi
 * supaya bisa dipakai di dalam TUI yang sama tanpa rebut stdin.
 */
export function BaseSelectionList<T, TItem extends SelectionListItem<T> = SelectionListItem<T>>({
  items,
  initialIndex = 0,
  controlledIndex,
  onSelect,
  onHighlight,
  isFocused = true,
  showNumbers = true,
  maxItemsToShow = 10,
  itemGap = 0,
  renderItem,
}: BaseSelectionListProps<T, TItem>): React.ReactElement {
  const [internalIndex, setInternalIndex] = useState(initialIndex);
  // Mode terkontrol: cursor datang dari luar (Shell), list tidak punya cursor sendiri.
  const activeIndex =
    controlledIndex !== undefined
      ? Math.min(controlledIndex, Math.max(0, items.length - 1))
      : internalIndex;
  const setActiveIndex = (fn: number | ((i: number) => number)) => {
    if (controlledIndex !== undefined) return;
    setInternalIndex((i) => (typeof fn === 'function' ? fn(i) : fn));
  };
  const [scrollOffset, setScrollOffset] = useState(() =>
    getScrollOffsetForIndex(activeIndex, items.length, maxItemsToShow),
  );

  // Sinkronisasi saat items berubah (filter/search).
  useEffect(() => {
    if (controlledIndex === undefined) {
      setInternalIndex((i) => Math.min(i, Math.max(0, items.length - 1)));
    }
  }, [items.length, controlledIndex]);

  // Jaga cursor di dalam window scroll.
  useEffect(() => {
    const maxOffset = Math.max(0, items.length - maxItemsToShow);
    if (activeIndex < scrollOffset) {
      setScrollOffset(activeIndex);
    } else if (activeIndex >= scrollOffset + maxItemsToShow) {
      setScrollOffset(getScrollOffsetForIndex(activeIndex, items.length, maxItemsToShow));
    } else if (scrollOffset > maxOffset) {
      setScrollOffset(maxOffset);
    }
  }, [activeIndex, items.length, scrollOffset, maxItemsToShow]);

  // onHighlight saat cursor berubah.
  useEffect(() => {
    const item = items[activeIndex];
    if (item && !item.disabled) onHighlight?.(item.value);
  }, [activeIndex, items, onHighlight]);

  const visibleItems = items.slice(scrollOffset, scrollOffset + maxItemsToShow);
  const numberColumnWidth = String(items.length).length;

  return (
    <Box flexDirection="column" gap={itemGap}>
      {visibleItems.map((item, index) => {
        const itemIndex = scrollOffset + index;
        const isSelected = activeIndex === itemIndex;

        let titleColor = 'white';
        let numberColor = 'white';
        if (isSelected) {
          titleColor = 'green';
          numberColor = 'green';
        } else if (item.disabled) {
          titleColor = 'gray';
          numberColor = 'gray';
        }
        if (!isFocused && !item.disabled) numberColor = 'gray';
        if (!showNumbers) numberColor = 'gray';

        const itemNumberText = `${String(itemIndex + 1).padStart(numberColumnWidth)}.`;

        return (
          <Box key={item.key} alignItems="flex-start">
            <Box minWidth={2} flexShrink={0}>
              <Text color={isSelected ? 'green' : 'white'}>{isSelected ? '›' : ' '}</Text>
            </Box>
            {showNumbers && (
              <Box marginRight={1} flexShrink={0} minWidth={itemNumberText.length}>
                <Text color={numberColor}>{itemNumberText}</Text>
              </Box>
            )}
            <Box flexGrow={1}>
              {renderItem(item, { isSelected, titleColor, numberColor })}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

export interface DescriptiveRadioSelectItem<T> extends SelectionListItem<T> {
  title: React.ReactNode;
  description: React.ReactNode;
}

/**
 * Item radio deskriptif: judul + deskripsi (pola DescriptiveRadioButtonSelect
 * Qwen Code).
 */
export function DescriptiveRadioButtonSelect<T>({
  items,
  initialIndex = 0,
  controlledIndex,
  onSelect,
  onHighlight,
  isFocused = true,
  showNumbers = false,
  maxItemsToShow = 10,
  itemGap = 0,
}: {
  items: Array<DescriptiveRadioSelectItem<T>>;
  initialIndex?: number;
  controlledIndex?: number;
  onSelect: (value: T) => void;
  onHighlight?: (value: T) => void;
  isFocused?: boolean;
  showNumbers?: boolean;
  maxItemsToShow?: number;
  itemGap?: number;
}): React.ReactElement {
  return (
    <BaseSelectionList<T, DescriptiveRadioSelectItem<T>>
      items={items}
      initialIndex={initialIndex}
      controlledIndex={controlledIndex}
      onSelect={onSelect}
      onHighlight={onHighlight}
      isFocused={isFocused}
      showNumbers={showNumbers}
      maxItemsToShow={maxItemsToShow}
      itemGap={itemGap}
      renderItem={(item, { titleColor }) => {
        const hasDescription =
          typeof item.description === 'string'
            ? item.description.trim().length > 0
            : item.description != null;
        return (
          <Box flexDirection="column" key={item.key}>
            <Text color={titleColor}>{item.title}</Text>
            {hasDescription &&
              (typeof item.description === 'string' ? (
                <Text color="gray">{item.description}</Text>
              ) : (
                item.description
              ))}
          </Box>
        );
      }}
    />
  );
}
