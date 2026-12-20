/**
 * test-renderer-m68.mjs — test komponen TUI v2 (M68, WS-2).
 *
 * Komponen di-render pakai ink testing harness (capture.tsx pattern)
 * dan diverifikasi teks hasil render, bukan cuma import sukses.
 * Rujukan budaya repo: test yang nge-drive runtime, bukan baca file.
 */
import assert from 'node:assert/strict';
import React from 'react';
import { Box, Text } from 'ink';
import { Spinner, BRAILLE_FRAMES } from '../src/renderer/Spinner.tsx';
import { ToolTrace as Trace, ToolTraceLine as TraceLine } from '../src/renderer/ToolMessage.tsx';
import { DiffBlock, parseDiffLines } from '../src/renderer/DiffBlock.tsx';
import { StatusBar, ctxBar } from '../src/renderer/StatusBar.tsx';
import { renderToString } from '../src/renderer/capture.tsx';

let pass = 0;
let fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`ok   ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL ${name}: ${e.message}`);
  }
}

async function main() {
// ---- Spinner ----
  await test('spinner: active nampilkan frame braille + label', async () => {
  const out = await renderToString(React.createElement(Spinner, { active: true, label: 'Reading file' }));
  assert.ok(out.includes('Reading file'), `label hilang di: ${out}`);
  assert.ok(BRAILLE_FRAMES.some((f) => out.includes(f)), `frame braille hilang di: ${out}`);
});
  await test('spinner: done nampilkan checkmark', async () => {
  const out = await renderToString(React.createElement(Spinner, { active: false, label: 'Reading file' }));
  assert.ok(out.includes('✓'), `checkmark hilang: ${out}`);
  assert.ok(out.includes('Reading file'));
});

// ---- Trace ----
  await test('trace: tool call + summary terkompres + konektor └', async () => {
  const steps = [
    { id: 1, tool: 'Read', args: 'src/db.js', summary: '145 lines', ok: true },
    { id: 2, tool: 'Bash', args: 'npm test', summary: 'exit 0 · 12 pass', ok: true, durationMs: 40 },
    { id: 3, tool: 'Edit', args: 'src/db.js', ok: undefined },
  ];
  const out = await renderToString(React.createElement(Trace, { steps }));
  assert.ok(out.includes('Read'), 'nama tool hilang');
  assert.ok(out.includes('src/db.js'), 'argumen hilang');
  assert.ok(out.includes('└'), 'konektor └ hilang');
  assert.ok(out.includes('145 lines'), 'summary hilang');
  assert.ok(out.includes('40ms'), 'durasi hilang');
  assert.ok(out.includes('●'), 'bullet hilang');
});
  await test('trace: step gagal = icon ✗ merah', async () => {
  const out = await renderToString(
    React.createElement(TraceLine, {
      step: { id: 1, tool: 'Bash', args: 'npm test', summary: 'exit 1', ok: false },
    })
  );
  assert.ok(out.includes('✗'), 'icon gagal hilang');
});

// ---- DiffBlock ----
  await test('parseDiffLines: klasifikasi add/del/ctx/hunk', async () => {
  const parsed = parseDiffLines(
    ['@@ -1,2 +1,2 @@', ' context line', '-old line', '+new line'].join('\n')
  );
  assert.equal(parsed.length, 4);
  assert.deepEqual(
    parsed.map((l) => l.type),
    ['hunk', 'ctx', 'del', 'add']
  );
});
  await test('diffblock: warna + truncation + counter baris tersembunyi', async () => {
  const many = Array.from({ length: 20 }, (_, i) => `+line ${i}`).join('\n');
  const out = await renderToString(React.createElement(DiffBlock, { diffText: many, maxLines: 10 }));
  assert.ok(out.includes('line 0'), 'baris awal hilang');
  assert.ok(out.includes('+10 baris'), `counter hidden hilang: ${out.slice(-200)}`);
});

// ---- StatusBar ----
  await test('ctxBar: proporsi benar', async () => {
  assert.equal(ctxBar(0), '░░░░░░░░░░');
  assert.equal(ctxBar(100), '▓▓▓▓▓▓▓▓▓▓');
  assert.equal(ctxBar(50), '▓▓▓▓▓░░░░░');
});
  await test('statusbar: model, ctx, mode, evolve queue, tally, cost', async () => {
  const out = await renderToString(
    React.createElement(StatusBar, {
      state: {
        model: 'claude-sonnet-4',
        ctxPercent: 41,
        mode: 'YOLO',
        evolveQueue: 3,
        costUsd: 0.0031,
        toolTally: { Read: 2, Bash: 1 },
      },
    })
  );
  assert.ok(out.includes('kian'), 'brand hilang');
  assert.ok(out.includes('claude-sonnet-4'), 'model hilang');
  assert.ok(out.includes('41%'), 'ctx hilang');
  assert.ok(out.includes('YOLO'), 'mode hilang');
  assert.ok(out.includes('evolve: 3 pending'), 'evolve queue hilang');
  assert.ok(out.includes('$0.0031'), 'cost hilang');
  assert.ok(out.includes('Read×2'), 'tally hilang');
});
  await test('statusbar: evolve 0 = tidak tampil, cost 0 = tidak tampil', async () => {
  const out = await renderToString(
    React.createElement(StatusBar, { state: { model: 'm', ctxPercent: 10, evolveQueue: 0, costUsd: 0 } })
  );
  assert.ok(!out.includes('evolve:'), 'evolve 0 harus hidden');
  assert.ok(!out.includes('$'), 'cost 0 harus hidden');
});

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
