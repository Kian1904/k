// tests/test-memory-auto-sync-m87.mjs — M87 (WS-1 sisa M76): auto-sync memory berkala.
//
// Scheduler: tick 30 dtk → cek config sync.intervalMin (0 = mati), mode cloud,
// lagi sibuk/gak, udah jatuh tempo/gak. Push + pull dua arah, best-effort.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMemoryAutoSync } from '../src/core/memory-auto-sync.ts';
import { readSyncConfig, writeSyncConfig, SYNC_DEFAULTS } from '../src/core/memory-sync-config.ts';

let pass = 0, fail = 0;
const check = (label, cond) => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}`); }
};

const cloudCfg = (over = {}) => ({
  mode: 'cloud', remote: 'https://example.com/x.git', transport: 'git',
  branch: 'memory-sync', auto: false, intervalMin: 5, ...over,
});

// ── 1. Config intervalMin ──────────────────────────────────────────────────
check('SYNC_DEFAULTS.intervalMin = 0 (mati by default)', SYNC_DEFAULTS.intervalMin === 0);
check('readSyncConfig file ga ada → intervalMin 0', readSyncConfig('/tmp/ga-ada-kian-m87.yaml').intervalMin === 0);

{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m87-'));
  const p = path.join(tmp, 'config.local.yaml');
  const merged = writeSyncConfig({ mode: 'cloud', remote: 'https://example.com/x.git', intervalMin: 15 }, p);
  check('writeSyncConfig roundtrip intervalMin 15', merged.intervalMin === 15 && readSyncConfig(p).intervalMin === 15);
  writeSyncConfig({ intervalMin: -3 }, p);
  check('intervalMin negatif → clamp 0', readSyncConfig(p).intervalMin === 0);
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ── 2. Skip conditions ─────────────────────────────────────────────────────
{
  const s = createMemoryAutoSync({ readConfig: () => cloudCfg({ mode: 'local', remote: '' }), sync: async () => ({ ok: true }) });
  const r = await s.tick();
  check('mode local → skip (local)', r.ran === false && r.reason === 'local');
}
{
  const s = createMemoryAutoSync({ readConfig: () => cloudCfg({ intervalMin: 0 }), sync: async () => ({ ok: true }) });
  const r = await s.tick();
  check('intervalMin 0 → skip (no-interval)', r.ran === false && r.reason === 'no-interval');
}
{
  const s = createMemoryAutoSync({ readConfig: () => cloudCfg(), isBusy: () => true, sync: async () => ({ ok: true }) });
  const r = await s.tick();
  check('task lagi jalan → skip (busy)', r.ran === false && r.reason === 'busy');
}

// ── 3. Jalan saat jatuh tempo + not-due + in-flight ────────────────────────
{
  let t = 0, calls = 0;
  const s = createMemoryAutoSync({
    readConfig: () => cloudCfg({ intervalMin: 5 }),
    now: () => t,
    sync: async (cfg) => { calls++; check('sync dapat config cloud', cfg.mode === 'cloud'); return { ok: true, detail: 'x' }; },
  });
  const r1 = await s.tick();
  check('tick pertama → jalan (ok)', r1.ran === true && r1.ok === true && calls === 1);
  t = 60_000;
  const r2 = await s.tick();
  check('belum 5 menit → skip (not-due)', r2.ran === false && r2.reason === 'not-due' && calls === 1);
  t = 5 * 60_000;
  const r3 = await s.tick();
  check('udah 5 menit → jalan lagi', r3.ran === true && calls === 2);
  check('status(): lastRunAt + running false', s.status().lastRunAt === 5 * 60_000 && s.status().running === false);
}
{
  let release;
  const gate = new Promise((res) => { release = res; });
  const s = createMemoryAutoSync({
    readConfig: () => cloudCfg({ intervalMin: 1 }),
    sync: async () => { await gate; return { ok: true }; },
  });
  const p1 = s.tick();
  const r2 = await s.tick();
  check('tick barengan → yang kedua skip (in-flight)', r2.ran === false && r2.reason === 'in-flight');
  release();
  const r1 = await p1;
  check('tick pertama selesai ok', r1.ran === true && r1.ok === true && s.status().inFlight === false);
}
{
  const s = createMemoryAutoSync({
    readConfig: () => cloudCfg({ intervalMin: 5 }),
    sync: async () => { throw new Error('remote mati'); },
  });
  const r = await s.tick();
  check('sync throw → ran true, ok false, detail error', r.ran === true && r.ok === false && /remote mati/.test(r.detail || ''));
}
{
  const s = createMemoryAutoSync({ readConfig: () => { throw new Error('config rusak'); }, sync: async () => ({ ok: true }) });
  const r = await s.tick();
  check('readConfig throw → skip (invalid), gak throw', r.ran === false && r.reason === 'invalid');
}

// ── 4. start/stop timer ────────────────────────────────────────────────────
{
  let calls = 0;
  const s = createMemoryAutoSync({
    readConfig: () => cloudCfg({ intervalMin: 5 }),
    sync: async () => { calls++; return { ok: true }; },
    tickMs: 5,
  });
  s.start();
  s.start(); // dobel → tetap satu timer
  check('start() → running true', s.status().running === true);
  await new Promise((r) => setTimeout(r, 30));
  s.stop();
  check('timer jalan (tick kepanggil) + stop() → running false', calls >= 1 && s.status().running === false);
}

// ── 5. Wiring: setup + repl ────────────────────────────────────────────────
const here = path.dirname(fileURLToPath(import.meta.url));
const setupSrc = fs.readFileSync(path.join(here, '../src/commands/setup.ts'), 'utf8');
const replSrc = fs.readFileSync(path.join(here, '../src/repl.js'), 'utf8');
check('setup.ts punya branch /setup sync interval', setupSrc.includes("action === 'interval'"));
check('setup.ts status nampilin interval', setupSrc.includes('interval:'));
check('repl.js import createMemoryAutoSync', replSrc.includes("from './core/memory-auto-sync.ts'"));
check('repl.js start autoSync', replSrc.includes('autoSync.start()'));
check('repl.js bungkus runInstruction dengan withBusy', replSrc.includes('withBusy(() => runInstruction('));
check('repl.js bungkus executePlan dengan withBusy', replSrc.includes('withBusy(() => executePlan('));

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
