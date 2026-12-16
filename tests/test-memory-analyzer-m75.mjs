/**
 * test-memory-analyzer-m75.mjs — M75: analyzer LLM untuk evolve.
 *
 * Cover: parse JSON ketat, validasi id (jangan percaya id karangan),
 * ekstraksi JSON dari balasan berantakan (fence + teks tambahan), tipe relasi,
 * batch analyzer di evolve pass.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseAnalyzerResult, extractJson, createLlmAnalyzer } from '../src/core/memory-analyzer.ts';
import { openMemoryDb, closeMemoryDb, getLinks } from '../src/core/memory-graph.ts';
import { evolvePass } from '../src/core/memory-evolve.ts';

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
  await test('parse: JSON bersih → link + supersedes', async () => {
    const r = parseAnalyzerResult(
      '{"links":[{"toId":"a1","type":"extends","strength":0.7}],"supersedes":["b2"]}',
      ['a1', 'b2'],
    );
    assert.equal(r.links.length, 1);
    assert.equal(r.links[0].type, 'extends');
    assert.equal(r.links[0].strength, 0.7);
    assert.deepEqual(r.supersedes, ['b2']);
  });

  await test('parse: id karangan DITOLAK (jangan percaya LLM)', async () => {
    const r = parseAnalyzerResult(
      '{"links":[{"toId":"hantu","type":"relates"}],"supersedes":["hantu2"]}',
      ['a1', 'b2'],
    );
    assert.equal(r.links.length, 0, 'id di luar daftar harus di-drop');
    assert.equal(r.supersedes.length, 0);
  });

  await test('parse: tipe relasi ga dikenal → di-drop', async () => {
    const r = parseAnalyzerResult('{"links":[{"toId":"a1","type":"ngarang"}]}', ['a1']);
    assert.equal(r.links.length, 0);
  });

  await test('parse: strength di-clamp 0..1', async () => {
    const r = parseAnalyzerResult('{"links":[{"toId":"a1","type":"relates","strength":5}]}', ['a1']);
    assert.equal(r.links[0].strength, 1);
    const r2 = parseAnalyzerResult('{"links":[{"toId":"a1","type":"relates","strength":-3}]}', ['a1']);
    assert.equal(r2.links[0].strength, 0);
  });

  await test('parse: JSON rusak → hasil kosong (bukan crash)', async () => {
    assert.equal(parseAnalyzerResult('bukan json sama sekali', ['a1']).links.length, 0);
    assert.equal(parseAnalyzerResult('{"links": [', ['a1']).links.length, 0);
    assert.equal(parseAnalyzerResult('', ['a1']).links.length, 0);
  });

  await test('extractJson: ambil objek dari balasan berantakan', async () => {
    assert.equal(extractJson('```json\n{"a":1}\n```'), '{"a":1}');
    assert.equal(extractJson('Ini jawaban saya: {"a":1} trainee'), '{"a":1}');
    assert.equal(extractJson('{"a":[1,2]}'), '{"a":[1,2]}');
    assert.equal(extractJson('ga ada json'), null);
  });

  await test('extractJson: string dengan kurung kurawal di dalamnya aman', async () => {
    const raw = '{"why":"kalimat dengan { kurawal } di dalam"}';
    assert.equal(extractJson(raw), raw);
  });

  await test('analyzer: pakai ask() dan parse hasilnya', async () => {
    let asked = 0;
    const analyzer = createLlmAnalyzer(async (sys, usr) => {
      asked++;
      assert.ok(sys.includes('JSON'), 'system prompt harus minta JSON');
      assert.ok(usr.includes('NOTE BARU'), 'user prompt harus ada note baru');
      return '{"links":[{"toId":"x1","type":"relates","strength":0.9}],"supersedes":[]}';
    });
    const note = {
      id: 'n1', path: '', title: 'T', type: 'fact', content: 'isi',
      keywords: [], context: '', tags: [], created_at: '', updated_at: '',
      last_accessed: '', retrieval_count: 0, strength: 1, is_latest: true,
      superseded_by: null, task_id: null, decay_at: null,
    };
    const cand = [{ ...note, id: 'x1', title: 'X' }];
    const r = await analyzer(note, cand);
    assert.equal(asked, 1);
    assert.equal(r.links.length, 1);
    assert.equal(r.links[0].toId, 'x1');
  });

  await test('evolve: batch analyzer dipakai (1 call untuk semua note)', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-batch-'));
    const prevVault = process.env.K_MEMORY_VAULT;
    process.env.K_MEMORY_VAULT = path.join(base, 'vault');
    try {
      const { upsertNote, notesDir } = await import('../src/core/memory-graph.ts');
      const db = openMemoryDb(path.join(base, 'mem.db'));
      const dir = notesDir(base);
      const { reflect } = await import('../src/core/memory-evolve.ts');
      upsertNote(db, dir, { id: 'old1', title: 'deploy', content: 'deploy pakai tag v1', keywords: ['deploy'] });
      upsertNote(db, dir, { id: 'old2', title: 'db', content: 'pakai sqlite', keywords: ['sqlite'] });
      // reflect() = nulis note + antri evolve (upsert doang ga nge-queue).
      reflect(db, dir, { id: 'new1', title: 'deploy', content: 'deploy pakai tag v2', keywords: ['deploy'] });

      let calls = 0;
      const batchAnalyze = async (batch) => {
        calls++;
        return {
          links: [{ fromId: 'new1', toId: 'old1', type: 'updates', strength: 1 }],
          supersedes: [{ fromId: 'new1', toId: 'old1' }],
        };
      };
      const r = await evolvePass(db, dir, { batchAnalyze });
      assert.equal(calls, 1, 'batch analyzer harus 1 call');
      assert.ok(r.superseded >= 1, 'supersede ga jalan');
      const links = getLinks(db, 'new1');
      assert.ok(links.some((l) => l.type === 'updates'), 'link updates ga ada');
      closeMemoryDb();
    } finally {
      if (prevVault === undefined) delete process.env.K_MEMORY_VAULT;
      else process.env.K_MEMORY_VAULT = prevVault;
      try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  await test('evolve: batch analyzer gagal → fallback heuristics (tetap jalan)', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-batch2-'));
    const prevVault = process.env.K_MEMORY_VAULT;
    process.env.K_MEMORY_VAULT = path.join(base, 'vault');
    try {
      const { upsertNote, notesDir } = await import('../src/core/memory-graph.ts');
      const db = openMemoryDb(path.join(base, 'mem.db'));
      const dir = notesDir(base);
      const { reflect } = await import('../src/core/memory-evolve.ts');
      upsertNote(db, dir, { id: 'h1', title: 'deploy', content: 'deploy pakai tag v1', keywords: ['deploy'] });
      reflect(db, dir, { id: 'h2', title: 'deploy', content: 'deploy pakai tag v2', keywords: ['deploy'] });
      const batchAnalyze = async () => { throw new Error('LLM mati'); };
      const r = await evolvePass(db, dir, { batchAnalyze });
      assert.ok(r.processed >= 1, 'evolve harus tetap jalan');
      assert.ok(r.linked + r.superseded >= 1, 'fallback heuristics harus linking');
      closeMemoryDb();
    } finally {
      if (prevVault === undefined) delete process.env.K_MEMORY_VAULT;
      else process.env.K_MEMORY_VAULT = prevVault;
      try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
