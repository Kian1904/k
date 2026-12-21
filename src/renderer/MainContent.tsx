/** MainContent.tsx — scrollable history + streaming + tool trace. Boxed.
 *
 * M110: height/width cap — box dulu bisa sepanjang layar (output grep 60 baris),
 * tiap repaint Ink nulis ulang seluruh box → kedap-kedip di Termux. Sekarang
 * jumlah baris dibatasi ke tinggi terminal, baris lama dipotong dengan penanda.
 */
import React from 'react';
import { Box, Text } from 'ink';
import type { ShellLine, TraceStep } from './types.ts';
import { HistoryItemDisplay } from './HistoryItemDisplay.tsx';
import { ToolTrace } from './ToolMessage.tsx';

const MAX_LINES = 200;

/** Perkiraan jumlah baris layar untuk satu teks (wrap). */
export function estimateRows(text: string, cols: number): number {
  const width = Math.max(10, cols);
  const lines = String(text ?? '').split('\n');
  let rows = 0;
  for (const l of lines) rows += Math.max(1, Math.ceil(l.length / width));
  return rows;
}

/** Ambil baris dari yang TERBARU sampai maxRows penuh. */
export function sliceToRows(
  lines: ShellLine[],
  maxRows: number,
  cols: number,
): { visible: ShellLine[]; hidden: number } {
  if (maxRows <= 0) return { visible: lines, hidden: 0 };
  const visible: ShellLine[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    // prefix label + margin 1 baris per item
    const rows = estimateRows(`${line.text}`, cols) + 1;
    if (used + rows > maxRows && visible.length > 0) {
      return { visible, hidden: i + 1 };
    }
    visible.unshift(line);
    used += rows;
  }
  return { visible, hidden: 0 };
}

// M110: React.memo — spinner/status tick gak perlu re-render seluruh history.
export const MainContent = React.memo(function MainContent({
  lines,
  streaming,
  traceSteps,
  maxRows,
  maxCols,
}: {
  lines: ShellLine[];
  streaming?: string | null;
  traceSteps?: TraceStep[];
  maxRows?: number;
  maxCols?: number;
}): React.ReactElement {
  const cols = maxCols && maxCols > 20 ? maxCols : 76;
  let visible = lines.slice(-MAX_LINES);
  let hidden = 0;

  if (maxRows && maxRows > 0) {
    const sliced = sliceToRows(visible, maxRows, cols);
    visible = sliced.visible;
    hidden = sliced.hidden + Math.max(0, lines.length - MAX_LINES);
  }

  if (visible.length === 0 && !streaming && !(traceSteps && traceSteps.length > 0)) {
    return (
      <Box paddingX={1} minHeight={4}>
        <Text color="gray">(belum ada output — ketik instruksi, /help untuk command)</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="#444" paddingX={1} minHeight={4}>
      {hidden > 0 && (
        <Text color="gray">… {hidden} item di atas (ketik /history buat lihat semua)</Text>
      )}
      {visible.map((line) => (
        <Box key={line.id} marginBottom={1}>
          <HistoryItemDisplay line={line} />
        </Box>
      ))}
      {streaming && (
        <Text color="white">
          {streaming}<Text color="#C46A4A">▌</Text>
        </Text>
      )}
      <ToolTrace steps={traceSteps ?? []} />
    </Box>
  );
});
