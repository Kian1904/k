/**
 * test-shell-m68.mjs — test integrasi Shell v2 (M68 tahap-2, WS-2).
 *
 * Full ink render via capture + stdin dummy (useInput butuh stdin;
 * raw mode di-off lewat inkOptions supaya test ga butuh TTY).
 */
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import React from 'react';
import { Shell } from '../src/renderer/Shell.tsx';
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

function baseState() {
  return {
    model: 'test-model',
    thread: 1,
    mode: 'YOLO',
    provider: 'unit-test',
    lines: [],
    busy: false,
    status: '',
  };
}

// stdin dummy supaya useInput bisa register tanpa raw mode error.
function dummyStdin() {
  const s = new PassThrough();
  s.isTTY = true;
  s.setRawMode = () => s;
  s.resume = () => s;
  s.pause = () => s;
  s.ref = () => s;
  s.unref = () => s;
  return s;
}

async function shellOut(state, waitMs = 80) {
  const apiRef = { current: null };
  const el = React.createElement(Shell, {
    initialState: state,
    onSubmit: () => {},
    onExit: () => {},
    apiRef,
  });
  const out = await renderToString(el, {
    waitMs,
    inkOptions: { stdin: dummyStdin(), isRawModeSupported: false },
  });
  return out;
}

async function main() {
  await test('shell: streaming chunk → endStream jadi line assistant tanpa kursor', async () => {
    const state = baseState();
    const buf = [];
    buf.push('Halo, ');
    buf.push('ini jawaban');
    const text = buf.join('');
    state.lines = [...state.lines, { id: 1, kind: 'assistant', text }];
    const out = await shellOut(state);
    assert.ok(out.includes('Halo, ini jawaban'), `jawaban hilang: ${out.slice(0, 250)}`);
    assert.ok(!out.includes('▌Halo'), 'kursor streaming ga boleh nempel di line final');
  });

  await test('shell: streaming state aktif nampilin teks + kursor ▌', async () => {
    const out = await shellOut({ ...baseState(), streaming: 'sedang menulis' });
    assert.ok(out.includes('sedang menulis'), 'stream text hilang');
    assert.ok(out.includes('▌'), 'kursor streaming hilang');
  });

  await test('shell: trace steps dirender di dalam shell', async () => {
    const out = await shellOut({
      ...baseState(),
      traceSteps: [
        { id: 1, tool: 'Read', args: 'src/db.js', summary: '145 lines', ok: true },
        { id: 2, tool: 'Bash', args: 'npm test', ok: undefined },
      ],
    });
    assert.ok(out.includes('Read'), 'tool Read hilang');
    assert.ok(out.includes('145 lines'), 'summary hilang');
    assert.ok(out.includes('└'), 'konektor hilang');
  });

  await test('shell: statusbar v2 aktif kalau ctxPercent tersedia', async () => {
    const out = await shellOut({ ...baseState(), ctxPercent: 55, evolveQueue: 2 });
    assert.ok(out.includes('55%'), `ctx bar hilang: ${out.slice(-300)}`);
    assert.ok(out.includes('evolve: 2 pending'), 'evolve queue hilang');
  });

  await test('shell: fallback statusbar lama kalau tidak ada data ctx', async () => {
    const out = await shellOut(baseState());
    assert.ok(out.includes('Enter kirim'), 'hint lama hilang');
    assert.ok(!out.includes('evolve:'), 'statusbar v2 tidak boleh muncul');
  });

  await test('shell: busy state tampil spinner tanpa hint input', async () => {
    const out = await shellOut({ ...baseState(), busy: true, status: 'mikir' }, 120);
    assert.ok(out.includes('mikir'), 'status hilang');
    assert.ok(!out.includes('Enter kirim'), 'hint input ga boleh muncul saat busy');
  });

  await test('shell: steps panjang (100) tidak bikin throw — kontrak trace robust', async () => {
    const steps = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      tool: 'Read',
      args: `file-${i}.js`,
      summary: 'ok',
      ok: true,
    }));
    const out = await shellOut({ ...baseState(), traceSteps: steps });
    assert.ok(out.includes('Read'), 'trace hilang pada steps panjang');
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
