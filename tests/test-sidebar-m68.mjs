/**
 * test-sidebar-m68.mjs — test layout adaptif + Sidebar (M68 tahap-3, WS-2).
 *
 * Desktop (≥100 kolom via inkOptions stdout columns) = sidebar muncul.
 * Mobile (80 kolom) = sidebar tidak ada. Seksi kosong = skip.
 */
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import React from 'react';
import { Shell, DESKTOP_MIN_WIDTH } from '../src/renderer/Shell.tsx';
import { Sidebar } from '../src/renderer/Sidebar.tsx';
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

async function shellOut(state, columns = 80, waitMs = 80) {
  const apiRef = { current: null };
  const el = React.createElement(Shell, {
    initialState: state,
    onSubmit: () => {},
    onExit: () => {},
    apiRef,
  });
  // width mengatur sink.columns → useStdout().columns baca dari situ.
  return await renderToString(el, {
    width: columns,
    waitMs,
    inkOptions: { stdin: dummyStdin(), isRawModeSupported: false },
  });
}

async function main() {
  await test('konstanta: DESKTOP_MIN_WIDTH = 100', async () => {
    assert.equal(DESKTOP_MIN_WIDTH, 100);
  });

  await test('sidebar: seksi terisi nampilin label uppercase + isi', async () => {
    const el = Sidebar({
      state: {
        tasks: [{ label: 'recon', done: true }, { label: 'exploit', done: false, current: true }],
        session: { user: 'kian', up: '2h' },
        git: { branch: 'master', rev: '46c1f73' },
        model: 'test-model',
        evolve: { queue: 3, lastAt: '14:20' },
      },
      width: 28,
    });
    const out = await renderToString(el, { waitMs: 60 });
    assert.ok(out.includes('TASKS'), 'judul tasks hilang');
    assert.ok(out.includes('✓ recon'), 'task done hilang');
    assert.ok(out.includes('▸ exploit'), 'task current hilang');
    assert.ok(out.includes('SESSION'), 'judul session hilang');
    assert.ok(out.includes('kian'), 'session value hilang');
    assert.ok(out.includes('GIT'), 'judul git hilang');
    assert.ok(out.includes('master'), 'branch hilang');
    assert.ok(out.includes('MODEL'), 'judul model hilang');
    assert.ok(out.includes('EVOLVE'), 'judul evolve hilang');
    assert.ok(out.includes('3 pending'), 'evolve queue hilang');
  });

  await test('sidebar: seksi kosong = skip (tanpa placeholder)', async () => {
    const el = Sidebar({ state: { model: 'only-model' }, width: 28 });
    const out = await renderToString(el, { waitMs: 60 });
    assert.ok(out.includes('MODEL'), 'model harus tampil');
    assert.ok(!out.includes('TASKS'), 'tasks kosong ga boleh muncul');
    assert.ok(!out.includes('EVOLVE'), 'evolve kosong ga boleh muncul');
  });

  // Layout adaptif — lewat Shell penuh dengan stdout palsu
  await test('shell mobile (80 kolom): sidebar TIDAK dirender', async () => {
    const { Shell } = await import('../src/renderer/Shell.tsx');
    const apiRef = { current: null };
    const el = React.createElement(Shell, {
      initialState: { ...baseState(), sidebar: { model: 'test-model', git: { branch: 'master' } } },
      onSubmit: () => {},
      onExit: () => {},
      apiRef,
    });
    const out = await renderToString(el, {
      waitMs: 80,
      inkOptions: { stdin: dummyStdin(), isRawModeSupported: false },
    });
    assert.ok(!out.includes('GIT'), 'sidebar ga boleh muncul di mobile');
    assert.ok(out.includes('Enter kirim'), 'shell mobile harus tetap utuh');
  });

  await test('shell desktop (120 kolom): sidebar muncul dengan isi', async () => {
    const { Shell } = await import('../src/renderer/Shell.tsx');
    const apiRef = { current: null };
    const el = React.createElement(Shell, {
      initialState: {
        ...baseState(),
        sidebar: { git: { branch: 'master', rev: '46c1f73' }, evolve: { queue: 1 } },
      },
      onSubmit: () => {},
      onExit: () => {},
      apiRef,
    });
    const out = await renderToString(el, {
      waitMs: 80,
      width: 120,
      inkOptions: { stdin: dummyStdin(), isRawModeSupported: false },
    });
    assert.ok(out.includes('GIT'), 'sidebar git hilang di desktop');
    assert.ok(out.includes('master'), 'branch hilang di desktop');
    assert.ok(out.includes('EVOLVE'), 'evolve section hilang');
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
