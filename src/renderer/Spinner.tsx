/**
 * Spinner.tsx — indikator animasi braille per-tool-step (M68, WS-2).
 *
 * Frame braille dipilih karena: ukuran konsisten, native unicode,
 * lancar di Termux, dan tidak butuh clear-screen manual (Ink yang
 * handle re-render — nol flicker by design).
 */
import React from 'react';
import { Text } from 'ink';

export const BRAILLE_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

// M110: Termux lebih lambat repaint-nya → frame spinner diperlambat biar
// gak kedap-kedip. Desktop tetap 80ms.
const IS_TERMUX = Boolean(process.env.TERMUX_VERSION) || (process.env.PREFIX || '').includes('com.termux');

export function Spinner({
  active,
  label,
  color = 'cyan',
  intervalMs = IS_TERMUX ? 220 : 80,
}: {
  active: boolean;
  label: string;
  color?: string;
  intervalMs?: number;
}): React.ReactElement {
  const [frame, setFrame] = React.useState(0);

  React.useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      setFrame((f) => (f + 1) % BRAILLE_FRAMES.length);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [active, intervalMs]);

  if (!active) {
    return (
      <Text color="green">✓ {label}</Text>
    );
  }
  return (
    <Text color={color}>
      {BRAILLE_FRAMES[frame]} {label}
    </Text>
  );
}
