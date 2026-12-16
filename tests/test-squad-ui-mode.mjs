// M46: UI mode selection regression (prefix K_ baru + kompat K_SROUTER_).
// M69 UPDATE: ink = DEFAULT saat TTY (WarpBar + PulseLine tanpa setup).
// Opt-out eksplisit: K_UI=plain. Kontrak baru:
//   TTY + tanpa env        → ink
//   TTY + K_UI=plain       → plain
//   TTY + K_UI=ink         → ink
//   non-TTY (apa pun env)  → plain
//   legacy K_SROUTER_UI masih kebaca, K_UI menang kalau dua-duanya ada.
import { shouldUseInk } from '../src/squad-ui.js';
let pass = 0, fail = 0;
const check = (l, c) => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}`));
check('ink by default on TTY (M69)', shouldUseInk({ env: {}, stdout: { isTTY: true } }));
check('plain on non-TTY', !shouldUseInk({ env: {}, stdout: { isTTY: false } }));
check('explicit ink on TTY tetap ink', shouldUseInk({ env: { K_UI: 'ink' }, stdout: { isTTY: true } }));
check('explicit ink on non-TTY tetap plain', !shouldUseInk({ env: { K_UI: 'ink' }, stdout: { isTTY: false } }));
check('opt-out K_UI=plain on TTY', !shouldUseInk({ env: { K_UI: 'plain' }, stdout: { isTTY: true } }));
check('legacy K_SROUTER_UI masih kebaca', shouldUseInk({ env: { K_SROUTER_UI: 'ink' }, stdout: { isTTY: true } }));
check('K_UI=plain menang atas legacy ink', !shouldUseInk({ env: { K_UI: 'plain', K_SROUTER_UI: 'ink' }, stdout: { isTTY: true } }));
console.log(`\n=== HASIL SQUAD-UI-MODE: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
