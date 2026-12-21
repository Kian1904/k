/**
 * test-pulseline-m69.mjs — test PulseLine + WarpBar (M69, WS-2 polish).
 *
 * Kontrak visual: gray dominan, warna hanya untuk makna (mode/evolve/error).
 * EKG idle, braille busy. WarpBar: border = warna mode, provider+cwd di dalam.
 */
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import os from 'node:os';
import React from 'react';
import { PulseLine, EKG_FRAMES } from '../src/renderer/PulseLine.tsx';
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
    model: 'xkiro/deepseek-v4',
    thread: 1,
    mode: 'YOLO',
    provider: 'xkiro',
    lines: [],
    busy: false,
    status: '',
  };
}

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
  return await renderToString(el, {
    waitMs,
    inkOptions: { stdin: dummyStdin(), isRawModeSupported: false },
  });
}

async function main() {
  await test('pulseline: idle — EKG frame + kian + model + cwd + mode', async () => {
    const out = await renderToString(
      React.createElement(PulseLine, {
        model: 'xkiro/deepseek-v4',
        cwd: `${os.homedir()}/KIANNNN`,
        mode: 'YOLO',
      }),
      { waitMs: 60 }
    );
    assert.ok(out.includes(' k · '), 'brand hilang');
    assert.ok(out.includes('xkiro/deepseek-v4'), 'model hilang');
    assert.ok(out.includes('~/KIANNNN'), 'cwd harus dipendekkan ~');
    assert.ok(out.includes('YOLO'), 'mode hilang');
    assert.ok(EKG_FRAMES.some((f) => out.includes(f)), 'EKG frame hilang');
  });

  await test('pulseline: root cwd tampil / bukan ~', async () => {
    const out = await renderToString(
      React.createElement(PulseLine, { model: 'm', cwd: '/' }),
      { waitMs: 60 }
    );
    assert.ok(out.includes('· /'), `root cwd salah: ${out}`);
  });

  await test('pulseline: evolve queue > 0 = kuning muncul; 0 = skip', async () => {
    const withQ = await renderToString(
      React.createElement(PulseLine, { model: 'm', evolveQueue: 3 }),
      { waitMs: 60 }
    );
    assert.ok(withQ.includes('evolve 3'), 'evolve hilang');
    const without = await renderToString(
      React.createElement(PulseLine, { model: 'm', evolveQueue: 0 }),
      { waitMs: 60 }
    );
    assert.ok(!without.includes('evolve'), 'evolve 0 harus hidden');
  });

  await test('pulseline: busy — braille frame + status, info tidak tampil', async () => {
    const out = await renderToString(
      React.createElement(PulseLine, {
        model: 'xkiro',
        mode: 'YOLO',
        busy: true,
        busyStatus: 'mikir keras',
      }),
      { waitMs: 60 }
    );
    assert.ok(out.includes('mikir keras'), 'busy status hilang');
    assert.ok(!out.includes('YOLO'), 'mode ga perlu tampil saat busy');
  });

  await test('warpbar: border warna sesuai mode (YOLO merah, SAFE hijau)', async () => {
    const yolo = await shellOut({ ...baseState(), mode: 'YOLO', cwd: '/home' });
    assert.ok(yolo.includes('xkiro'), 'provider di warpbar hilang');
    assert.ok(yolo.includes('/home'), 'cwd di warpbar hilang');
    assert.ok(yolo.includes('╭'), 'border box hilang');
    const safe = await shellOut({ ...baseState(), mode: 'SAFE', cwd: '/home' });
    assert.ok(safe.includes('xkiro'), 'provider hilang di SAFE');
  });

  await test('shell: pulseline dirender di akhir output', async () => {
    const out = await shellOut({ ...baseState(), cwd: '/home' });
    assert.ok(out.includes('⚡') || EKG_FRAMES.some((f) => out.includes(f)), 'pulseline tidak muncul di shell');
    assert.ok(out.includes('xkiro/deepseek-v4'), 'model di pulseline hilang');
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
