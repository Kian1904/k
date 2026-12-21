// tests/test-tui-ux-m108.mjs — TUI/UX: command palette + spacing
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

// ── 1. CommandPalette.tsx: komponen eksis ──────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'CommandPalette.tsx'), 'utf8');
  check('palette: komponen ada', src.includes('export function CommandPalette'));
  check('palette: ada ↑↓ hint', src.includes('↑↓'));
}

// ── 2. Shell.tsx: import palette + COMMANDS + render ───────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'Shell.tsx'), 'utf8');
  check('shell: import CommandPalette', src.includes("import { CommandPalette }"));
  check('shell: import COMMANDS', src.includes("import { COMMANDS }"));
  check('shell: render <CommandPalette', src.includes('<CommandPalette'));
  check('shell: paletteItems computed', src.includes('paletteItems'));
  check('shell: PALETTE_ARG_COMMANDS /plan', src.includes('/plan'));
  check('shell: escape cancels palette', src.includes('key.escape'));
  check('shell: Tab completes', src.includes('key.tab'));
}

// ── 3. MainContent.tsx: spacing ────────────────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'MainContent.tsx'), 'utf8');
  check('main: marginBottom user/assistant', src.includes("marginBottom={line.kind === 'user' || line.kind === 'assistant' ? 1 : 0}"));
}

// ── 4. command-registry.js: 6 command baru ─────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'command-registry.js'), 'utf8');
  check('registry: /memory added', src.includes("/memory"));
  check('registry: /tools added', src.includes("/tools"));
  check('registry: /plugin added', src.includes("/plugin"));
  check('registry: /task added', src.includes("/task"));
  check('registry: /clear added', src.includes("/clear"));
  check('registry: /setup added', src.includes("/setup"));
  check('registry: /update added', src.includes('/update'));
  // urut abjad: ambil semua name, bandingkan dengan versi sorted
  const nameList = src.match(/name: '\/[a-z]+'/g);
  if (nameList) {
    const sorted = [...nameList].sort();
    const ok = nameList.every((n, i) => n === sorted[i]);
    check('registry: urut abjad', ok);
  }
}

// ── 5. spacing di Shell: marginTop main content + footer ──────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'Shell.tsx'), 'utf8');
  check('shell: marginTop on mainContent', src.includes('marginTop={1}') && src.includes('flexGrow={1}'));
  check('shell: marginTop on footer wrapper', (src.match(/marginTop={1}/g) || []).length >= 3);
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
