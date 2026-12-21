// tests/test-tui-flicker-m110.mjs — M110: TUI anti-flicker di Termux.
//
// Penyebab kedap-kedip:
//   1. streamChunk → setState per token → Ink repaint tiap token
//   2. PulseLine timer 660ms jalan walau idle → repaint terus
//   3. Spinner 80ms terlalu cepat utk Termux
//   4. MainContent re-render tiap tick walau lines gak berubah
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'Shell.tsx'), 'utf8');
  check('shell: ada streamTimer', src.includes('streamTimer'));
  check('shell: throttle ms', src.includes('STREAM_FLUSH_MS'));
  check('shell: flush terjadwal (bukan per token)', src.includes('if (streamTimer.current) return'));
  check('shell: clearTimeout di endStream', src.includes('clearTimeout(streamTimer.current)'));
  check('shell: cleanup unmount', src.includes('clearTimeout(streamTimer.current)') && src.includes('apiRef.current = null;'));
  check('shell: batch pushLine', src.includes('lineQueue'));
  check('shell: flush line 16ms', src.includes('}, 16);'));
  check('shell: kirim maxRows ke MainContent', src.includes('maxRows={termHeight'));
  check('shell: kirim maxCols ke MainContent', src.includes('maxCols={Math.max(30, termWidth - 6)}'));
}

{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'PulseLine.tsx'), 'utf8');
  check('pulse: animasi hanya saat busy', src.includes('if (!busy) { setFrame(0); return; }'));
  check('pulse: effect deps [busy]', src.includes('}, [busy]);'));
}

{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'Spinner.tsx'), 'utf8');
  check('spinner: deteksi Termux', src.includes('TERMUX_VERSION'));
  check('spinner: interval Termux lebih lambat', src.includes('IS_TERMUX ? 220 : 80'));
}

{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'MainContent.tsx'), 'utf8');
  check('main: React.memo', src.includes('React.memo(function MainContent'));
  check('main: export estimateRows', src.includes('export function estimateRows'));
  check('main: export sliceToRows', src.includes('export function sliceToRows'));
  check('main: penanda item di atas', src.includes('item di atas'));
}

// ── sliceToRows: fungsional ────────────────────────────────────────────────
{
  const { estimateRows, sliceToRows } = await import('../src/renderer/MainContent.tsx');
  check('estimateRows: 100 char @40 = 3 baris', estimateRows('x'.repeat(100), 40) === 3, String(estimateRows('x'.repeat(100), 40)));
  check('estimateRows: multiline', estimateRows('a\nb\nc', 40) === 3);
  const lines = Array.from({ length: 30 }, (_, i) => ({ id: i, kind: 'info', text: `baris ${i}` }));
  const s = sliceToRows(lines, 10, 40);
  check('sliceToRows: batasi ke maxRows', s.visible.length <= 6, String(s.visible.length));
  check('sliceToRows: ambil dari terbaru', s.visible[s.visible.length - 1].text === 'baris 29');
  check('sliceToRows: hidden dihitung', s.hidden === 30 - s.visible.length, String(s.hidden));
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
