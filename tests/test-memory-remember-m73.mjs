/**
 * test-memory-remember-m73.mjs — M73 (WS-1): integrasi remember → note.
 *
 * Cover: executeRemember dual-write (decisions + memory graph), graph
 * best-effort (kalau graph gagal, remember tetap sukses), /memory command.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeRemember } from '../src/core/execution/memory.ts';
import { openMemoryDb, closeMemoryDb, getNote, queueSize } from '../src/core/memory-graph.ts';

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
  await test('remember: dual write — decisions + graph note', async () => {
    const saved = [];
    const graphCalls = [];
    const r = executeRemember('prefer_esm', 'pakai ESM import', 'build', {
      saveDecision: (input) => saved.push(input),
      toGraph: (key, value, ctx) => graphCalls.push([key, value, ctx]),
    });
    assert.equal(r.key, 'prefer_esm');
    assert.equal(saved.length, 1, 'decisions ga ke-save');
    assert.equal(saved[0].value, 'pakai ESM import');
    assert.equal(graphCalls.length, 1, 'graph ga ditulis');
    assert.equal(graphCalls[0][0], 'prefer_esm');
  });

  await test('remember: graph gagal → remember tetap sukses (best-effort)', async () => {
    const saved = [];
    const r = executeRemember('k', 'v', undefined, {
      saveDecision: (input) => saved.push(input),
      toGraph: () => { throw new Error('graph ledak'); },
    });
    assert.equal(r.value, 'v', 'remember harus tetap sukses');
    assert.equal(saved.length, 1);
  });

  await test('remember: note beneran muncul di memory graph + antri evolve', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-mem-int-'));
    const prevHome = process.env.HOME;
    process.env.HOME = base;
    try {
      executeRemember('deploy_tag', 'deploy pakai tag v1', 'release', {
        saveDecision: () => {},
      });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const row = db
        .prepare("SELECT id FROM memory_notes WHERE title = 'deploy_tag'")
        .get();
      assert.ok(row?.id, 'note ga ada di graph');
      const note = getNote(db, String(row.id));
      assert.equal(note.content, 'deploy pakai tag v1');
      assert.equal(note.type, 'fact');
      assert.ok(queueSize(db) >= 1, 'note ga antri evolve');
      closeMemoryDb();
    } finally {
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  await test('remember: nilai BERBEDA dengan key sama → dua note (update)', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-mem-int2-'));
    const prevHome = process.env.HOME;
    process.env.HOME = base;
    try {
      executeRemember('model_pilihan', 'pakai deepseek', 'ctx', { saveDecision: () => {} });
      executeRemember('model_pilihan', 'pakai qwen3', 'ctx', { saveDecision: () => {} });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const rows = db
        .prepare("SELECT id, content FROM memory_notes WHERE title = 'model_pilihan'")
        .all();
      assert.equal(rows.length, 2, 'dua nilai beda harus dua note');
      closeMemoryDb();
    } finally {
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  await test('regresi: nilai lama TIDAK ditimpa (sejarah utuh)', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-mem-hist-'));
    const prevHome = process.env.HOME;
    process.env.HOME = base;
    try {
      executeRemember('model_pilihan', 'pakai deepseek', 'ctx', { saveDecision: () => {} });
      executeRemember('model_pilihan', 'pakai qwen3', 'ctx', { saveDecision: () => {} });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const rows = db
        .prepare("SELECT content FROM memory_notes WHERE title = 'model_pilihan'")
        .all();
      const contents = rows.map((r) => String(r.content)).sort();
      assert.deepEqual(
        contents,
        ['pakai deepseek', 'pakai qwen3'],
        'nilai lama harus tetep ada (history), ga ditimpa'
      );
      closeMemoryDb();
    } finally {
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  await test('regresi: evolve terdeteksi konflik key sama → updates + superseded', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-mem-conf-'));
    const prevHome = process.env.HOME;
    process.env.HOME = base;
    try {
      executeRemember('deploy_tag', 'deploy pakai tag v1', 'ctx', { saveDecision: () => {} });
      executeRemember('deploy_tag', 'deploy pakai tag v2', 'ctx', { saveDecision: () => {} });
      const g = await import('../src/core/memory-graph.ts');
      const e = await import('../src/core/memory-evolve.ts');
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const notes = g.notesDir(path.join(base, '.kian_data'));
      const r = await e.evolvePass(db, notes);
      // M109: supersede key sama sekarang langsung saat remember, jadi
      // evolve ga perlu (dan ga akan) nge-supersede lagi — yang penting
      // state akhirnya: note lama superseded, di bawah ini.
      assert.ok(r.superseded >= 0, `evolve error (superseded=${r.superseded})`);
      const old = db
        .prepare("SELECT is_latest, superseded_by FROM memory_notes WHERE content = 'deploy pakai tag v1'")
        .get();
      assert.equal(Number(old?.is_latest), 0, 'note lama harus superseded');
      assert.ok(old?.superseded_by, 'superseded_by harus diisi');
      closeMemoryDb();
    } finally {
      if (prevHome === undefined) delete process.env.HOME;
      else process.env.HOME = prevHome;
      try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  await test('/memory: command export + subcommand terdaftar', async () => {
    const { handleMemory } = await import('../src/commands/memory.ts');
    assert.equal(typeof handleMemory, 'function');
    // M74 (WS-3): fileURLToPath — URL.pathname di Windows = "/D:/a/k/k/..."
    // lalu di-join lagi → "D:\D:\a\k\k\..." (dobel drive letter).
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = fs.readFileSync(path.join(here, '../src/commands/memory.ts'), 'utf8');
    for (const sub of ['status', 'list', 'show', 'evolve', 'sync']) {
      assert.ok(src.includes(`'${sub}'`), `subcommand ${sub} ga ada`);
    }
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
