/**
 * test-memory-reflect-m73.mjs — M73 (WS-1): auto-reflect setelah task selesai.
 *
 * Reflect pass = note episode (jejak langkah), deterministik tanpa LLM call.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { autoReflect } from '../src/core/memory-reflect.ts';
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

function withHome(fn) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-refl-'));
  const prev = process.env.HOME;
  process.env.HOME = base;
  try {
    return fn(base);
  } finally {
    if (prev === undefined) delete process.env.HOME;
    else process.env.HOME = prev;
    closeMemoryDb();
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function main() {
  await test('reflect: note episode dibuat + antri evolve', async () => {
    await withHome((base) => {
      autoReflect({
        instruction: 'bikin modul login',
        summary: 'selesai, 3 file dibuat',
        steps: [{ action: 'write', target: 'a.js' }, { action: 'bash', target: 'npm test', ok: false }],
      });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const rows = db.prepare('SELECT id, type, content FROM memory_notes').all();
      assert.equal(rows.length, 1, 'note ga dibuat');
      assert.equal(rows[0].type, 'episode', 'tipe harus episode');
      assert.ok(String(rows[0].content).includes('bikin modul login'), 'instruksi ga masuk');
      assert.ok(String(rows[0].content).includes('a.js'), 'langkah ga masuk');
      assert.ok(String(rows[0].content).includes('(gagal)'), 'status gagal ga masuk');
      assert.equal(queueSize(db), 1, 'nggak antri evolve');
    });
  });

  await test('reflect: task sama → note sama (nggak gaduhan)', async () => {
    await withHome((base) => {
      autoReflect({ instruction: 'x', summary: 'y' });
      autoReflect({ instruction: 'x', summary: 'y' });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const n = db.prepare('SELECT COUNT(*) AS c FROM memory_notes').get();
      assert.equal(Number(n.c), 1, 'note harus dedup');
    });
  });

  await test('reflect: task beda → note beda', async () => {
    await withHome((base) => {
      autoReflect({ instruction: 'task A', summary: 'x' });
      autoReflect({ instruction: 'task B', summary: 'y' });
      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
      const n = db.prepare('SELECT COUNT(*) AS c FROM memory_notes').get();
      assert.equal(Number(n.c), 2, 'dua task = dua note');
    });
  });

  await test('reflect: file .md ditulis (bisa dibaca di Obsidian)', async () => {
    await withHome((base) => {
      autoReflect({ instruction: 'tulis file', summary: 'ok' });
      const dir = path.join(base, '.kian_data', 'memory');
      const files = fs.readdirSync(dir);
      assert.ok(files.length >= 1, 'file .md ga ada');
      assert.ok(files[0].endsWith('.md'));
      const raw = fs.readFileSync(path.join(dir, files[0]), 'utf8');
      assert.ok(raw.includes('type: episode'), 'frontmatter type salah');
    });
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
