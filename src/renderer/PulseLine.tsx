/**
 * PulseLine.tsx — single-line living status (M69, WS-2 lanjutan).
 *
 * Prinsip warna: GRAY dominan, warna HANYA untuk makna (mode bahaya,
 * error, evolve queue > 0). EKG beat berdetak saat idle — satu simbol,
 * pelan, tidak norak. Saat busy: beat diganti spinner kontekstual.
 */
import React from 'react';
import { Text } from 'ink';
import { BRAILLE_FRAMES } from './Spinner.tsx';
import { osHomedir, shortenCwd } from './paths.ts';


/** Fase EKG — berputar pelan (660ms per frame, jangan buru-buru). */
const EKG_FRAMES = ['‿', '︱', 'ノ', '︱'];
export { EKG_FRAMES };

export function PulseLine({
  model,
  cwd,
  mode,
  ctxPercent,
  evolveQueue,
  busy,
  busyStatus,
}: {
  model: string;
  cwd?: string;
  mode?: string;
  ctxPercent?: number;
  evolveQueue?: number;
  busy?: boolean;
  busyStatus?: string;
}): React.ReactElement {
  const [frame, setFrame] = React.useState(0);

  // M110: animasi EKG cuma jalan saat busy. Dulu timer 660ms jalan terus
  // walau idle → Ink repaint seluruh layar tiap 0.66 dtk → kedap-kedip di
  // Termux. Sekarang idle = frame statis, nol repaint.
  React.useEffect(() => {
    if (!busy) { setFrame(0); return; }
    const timer = setInterval(() => {
      setFrame((f) => (f + 1) % EKG_FRAMES.length);
    }, 660);
    return () => clearInterval(timer);
  }, [busy]);

  // cwd dipendekkan: home → ~, root → /. Pakai helper paths.ts supaya
  // jalan di Termux, Linux, macOS, Windows (path Termux cuma salah satu).
  const cwdShort = shortenCwd(cwd);
  const modeColor = mode === 'YOLO' ? 'red' : mode === 'WELL-WELL' ? 'yellow' : mode ? 'green' : 'gray';

  return (
    <Text>
      <Text color={busy ? 'cyan' : 'green'}>
        {busy ? BRAILLE_FRAMES[frame % BRAILLE_FRAMES.length] : EKG_FRAMES[frame]}
      </Text>
      {busy && busyStatus ? (
        <Text color="gray"> {busyStatus}</Text>
      ) : (
        <>
          <Text color="gray"> kian · {model}</Text>
          {cwdShort && <Text color="gray"> · {cwdShort}</Text>}
          {mode && (
            <>
              <Text color="gray"> · </Text>
              <Text color={modeColor}>{mode}</Text>
            </>
          )}
          {ctxPercent !== undefined && (
            <>
              <Text color="gray"> · ctx </Text>
              <Text color={ctxPercent >= 80 ? 'red' : 'gray'}>{ctxPercent}%</Text>
            </>
          )}
          {evolveQueue !== undefined && evolveQueue > 0 && (
            <>
              <Text color="gray"> · </Text>
              <Text color="yellow">evolve {evolveQueue}</Text>
            </>
          )}
        </>
      )}
    </Text>
  );
}
