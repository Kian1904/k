// tests/test-tui-approval-m103.mjs — M103: approval/ask_user di tengah task
// (TUI) bisa dijawab — input dibuka walau busy saat nunggu jawaban.
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';

const ROOT = path.resolve(import.meta.dirname, '..');

let pass = 0, fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`); }
};

const shellSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'Shell.tsx'), 'utf8');
const typesSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'types.ts'), 'utf8');
const replSrc = fs.readFileSync(path.join(ROOT, 'src', 'repl.js'), 'utf8');
const promptSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'InputPrompt.tsx'), 'utf8');

// ── 1. state + api ─────────────────────────────────────────────────────────
check('types: ShellState punya awaitingInput', typesSrc.includes('awaitingInput?: boolean'));
check('types: ShellApi punya setAwaitingInput', typesSrc.includes('setAwaitingInput(on: boolean): void'));

// ── 2. Shell: input dibuka saat awaitingInput ──────────────────────────────
check('shell: guard busy jadi busy && !awaitingInput',
  shellSrc.includes('if (state.busy && !state.awaitingInput) return;'));
check('shell: api setAwaitingInput ada di instance', shellSrc.includes('setAwaitingInput(on) { setState'));
check('shell: proxy startShell punya setAwaitingInput', shellSrc.includes('setAwaitingInput: (on) =>'));
check('shell: InputPrompt dikasih awaitingInput', shellSrc.includes('awaitingInput={state.awaitingInput}'));

// ── 3. repl: ask() buka kunci + tutup lagi ────────────────────────────────
check('repl: ask setAwaitingInput(true)', replSrc.includes('shell.api.setAwaitingInput(true)'));
check('repl: ask setAwaitingInput(false) saat resolve', replSrc.includes('shell.api.setAwaitingInput(false)'));

// ── 4. InputPrompt: tampilkan input (bukan spinner) saat awaitingInput ────
check('inputprompt: showSpinner = busy && !awaitingInput', promptSrc.includes('const showSpinner = busy && !awaitingInput;'));

// ── 5. render: awaitingInput → input box muncul walau busy ────────────────
{
  const { InputPrompt } = await import('../src/renderer/InputPrompt.tsx');
  const { renderToString } = await import('../src/renderer/capture.tsx');

  const outBusy = await renderToString(
    React.createElement(InputPrompt, { input: '', busy: true, status: 'bekerja', mode: 'SAFE' })
  );
  check('render: busy tanpa awaitingInput → spinner/status', /bekerja/.test(outBusy) || !outBusy.includes('> '));

  const outAsk = await renderToString(
    React.createElement(InputPrompt, { input: '1', busy: true, awaitingInput: true, status: 'bekerja', mode: 'SAFE' })
  );
  check('render: busy + awaitingInput → input box tampil', outAsk.includes('>') && outAsk.includes('1'), outAsk.slice(0, 120));
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
