/**
 * test-memory-supersede-m109.mjs — koreksi fakta harus langsung menang.
 *
 * Regresi dari tes live 2026-12-21: remember "ungu tua" lalu koreksi
 * "hijau zamrud" dengan key sama, restart, agent tetap jawab nilai lama
 * karena supersede baru terjadi di evolve pass (yang belum tentu jalan
 * sebelum recall berikutnya), dan remember identik berulang mengantri
 * evolve berkali-kali.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeRemember } from '../src/core/execution/memory.ts';
import { openMemoryDb, closeMemoryDb, retrieveNotes, queueSize } from '../src/core/memory-graph.ts';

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

function withHome(fn) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-mem-m109-'));
  const prevHome = process.env.HOME;
  process.env.HOME = base;
  try {
    return fn(base);
  } finally {
    closeMemoryDb();
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function main() {
  await test('koreksi key sama: nilai lama langsung is_latest=0 TANPA evolve', async () => {
    withHome((base) => {
      executeRemember('favorite_color', 'warna favorit ungu tua', 'ctx', { saveDecision: () => {} });
      executeRemember('favorite_color', 'warna favorit hijau zamrud', 'ctx', { saveDecision: () => {} });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const rows = db
        .prepare("SELECT content, is_latest, superseded_by FROM memory_notes WHERE title = 'favorite_color'")
        .all();
      assert.equal(rows.length, 2, 'sejarah harus tetap dua note');
      const latest = rows.filter((r) => Number(r.is_latest) === 1);
      assert.equal(latest.length, 1, `harus tepat satu latest, dapat ${latest.length}`);
      assert.match(String(latest[0].content), /hijau zamrud/, 'yang latest harus koreksi');
      const old = rows.find((r) => /ungu tua/.test(String(r.content)));
      assert.ok(old?.superseded_by, 'note lama harus punya superseded_by');
    });
  });

  await test('recall setelah koreksi: hanya nilai baru yang muncul', async () => {
    withHome((base) => {
      executeRemember('favorite_color', 'warna favorit ungu tua', 'ctx', { saveDecision: () => {} });
      executeRemember('favorite_color', 'warna favorit hijau zamrud', 'ctx', { saveDecision: () => {} });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const hits = retrieveNotes(db, 'warna favorit apa', { limit: 5, expand: false });
      const contents = hits.map((h) => h.content).join(' | ');
      assert.match(contents, /hijau zamrud/, 'recall harus nemu koreksi');
      assert.doesNotMatch(contents, /ungu tua/, 'recall ga boleh bawa nilai lama');
    });
  });

  await test('remember identik berulang: tidak mengantri evolve lagi', async () => {
    withHome((base) => {
      executeRemember('pet_name', 'kucing namanya Mochi', 'ctx', { saveDecision: () => {} });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const before = queueSize(db);
      executeRemember('pet_name', 'kucing namanya Mochi', 'ctx', { saveDecision: () => {} });
      executeRemember('pet_name', 'kucing namanya Mochi', 'ctx', { saveDecision: () => {} });
      assert.equal(queueSize(db), before, 'remember identik ga boleh nambah antrian evolve');
      const rows = db.prepare("SELECT id FROM memory_notes WHERE title = 'pet_name'").all();
      assert.equal(rows.length, 1, 'remember identik ga boleh bikin note baru');
    });
  });

  await test('koreksi beruntun: hanya nilai terakhir yang latest', async () => {
    withHome((base) => {
      executeRemember('kota', 'tinggal di Depok', 'ctx', { saveDecision: () => {} });
      executeRemember('kota', 'tinggal di Bogor', 'ctx', { saveDecision: () => {} });
      executeRemember('kota', 'tinggal di Jakarta', 'ctx', { saveDecision: () => {} });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const latest = db
        .prepare("SELECT content FROM memory_notes WHERE title = 'kota' AND is_latest = 1")
        .all();
      assert.equal(latest.length, 1);
      assert.match(String(latest[0].content), /Jakarta/);
    });
  });

  await test('seq (rowid) beneran kebaca, bukan selalu 0', async () => {
    withHome((base) => {
      executeRemember('a_key', 'nilai a', 'ctx', { saveDecision: () => {} });
      executeRemember('b_key', 'nilai b', 'ctx', { saveDecision: () => {} });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const hits = retrieveNotes(db, 'nilai', { limit: 5, expand: false });
      assert.ok(hits.length >= 2);
      assert.ok(hits.every((h) => (h.seq ?? 0) > 0), 'seq harus > 0 (SELECT rowid, *)');
    });
  });

  await test('nilai lama di-remember lagi setelah koreksi: dia yang latest lagi', async () => {
    withHome((base) => {
      executeRemember('favorite_color', 'warna favorit ungu tua', 'ctx', { saveDecision: () => {} });
      executeRemember('favorite_color', 'warna favorit hijau zamrud', 'ctx', { saveDecision: () => {} });
      executeRemember('favorite_color', 'warna favorit ungu tua', 'ctx', { saveDecision: () => {} });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const latest = db
        .prepare("SELECT content FROM memory_notes WHERE title = 'favorite_color' AND is_latest = 1")
        .all();
      assert.equal(latest.length, 1);
      assert.match(String(latest[0].content), /ungu tua/);
    });
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
