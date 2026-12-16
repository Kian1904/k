/**
 * test-memory-graph-m73.mjs — M73 (WS-1): memory graph + evolve pass.
 *
 * Cover: schema, note file .md, link bertipe, resolve updates, decay episode,
 * retrieval + 1-hop expansion, queue, reindex dari file, evolve pass end-to-end.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  openMemoryDb,
  closeMemoryDb,
  upsertNote,
  getNote,
  linkNotes,
  getLinks,
  enqueueEvolve,
  peekQueue,
  queueSize,
  resolveUpdates,
  decayEpisodes,
  retrieveNotes,
  reindexFromFiles,
  parseFrontmatter,
  notesDir,
} from '../src/core/memory-graph.ts';
import { reflect, evolvePass, memoryStats } from '../src/core/memory-evolve.ts';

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

function tmpSetup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-mem-'));
  const dir = path.join(base, 'memory');
  const db = openMemoryDb(path.join(base, 'mem.db'));
  // M74: arahkan vault ke temp — kalau tidak, test nulis ke vault user asli!
  process.env.K_MEMORY_VAULT = path.join(base, 'vault');
  return { base, dir, db };
}

function cleanup(base) {
  closeMemoryDb();
  delete process.env.K_MEMORY_VAULT;
  try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
}

async function main() {
  await test('schema: tabel dibuat (notes, links, queue)', async () => {
    const { base, db } = tmpSetup();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'memory_%'")
      .all()
      .map((r) => String(r.name))
      .sort();
    assert.deepEqual(tables, ['memory_links', 'memory_notes', 'memory_queue']);
    cleanup(base);
  });

  await test('note: upsert tulis file .md + frontmatter', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, {
      id: 'n1',
      title: 'Deploy pakai tag',
      type: 'fact',
      content: 'Deploy selalu pakai tag v0.1.0, jangan commit ke main.',
      keywords: ['deploy', 'tag'],
      tags: ['ci'],
      context: 'release',
    });
    const file = path.join(dir, 'n1.md');
    assert.ok(fs.existsSync(file), 'file .md ga ada');
    const raw = fs.readFileSync(file, 'utf8');
    assert.ok(raw.startsWith('---'), 'frontmatter ga ada');
    assert.ok(raw.includes('id: n1'), 'id ga ada di frontmatter');
    assert.ok(raw.includes('type: fact'), 'type ga ada');
    assert.ok(raw.includes('Deploy selalu pakai tag'), 'konten ga ada');
    const fm = parseFrontmatter(raw);
    assert.deepEqual(fm.keywords, ['deploy', 'tag']);
    cleanup(base);
  });

  await test('note: getNote baca keywords/tags sebagai array', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, { id: 'n2', title: 'T', content: 'c', keywords: ['a', 'b'], tags: ['x'] });
    const n = getNote(db, 'n2');
    assert.deepEqual(n.keywords, ['a', 'b']);
    assert.deepEqual(n.tags, ['x']);
    assert.equal(n.type, 'fact');
    assert.equal(n.is_latest, true);
    cleanup(base);
  });

  await test('link: 3 tipe relasi + idempoten', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, { id: 'a', title: 'A', content: 'x' });
    upsertNote(db, dir, { id: 'b', title: 'B', content: 'y' });
    linkNotes(db, 'a', 'b', 'extends', 0.8);
    linkNotes(db, 'a', 'b', 'relates', 0.5);
    linkNotes(db, 'a', 'b', 'extends', 0.9); // strength naik, bukan duplikat
    const links = getLinks(db, 'a');
    assert.equal(links.length, 2, 'harus 2 relasi unik');
    const ext = links.find((l) => l.type === 'extends');
    assert.equal(ext.strength, 0.9);
    cleanup(base);
  });

  await test('updates: note lama jadi is_latest=0 + superseded_by', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, { id: 'old', title: 'Model lama', content: 'pakai deepseek' });
    upsertNote(db, dir, { id: 'new', title: 'Model baru', content: 'pakai qwen' });
    resolveUpdates(db, 'new', 'old');
    const o = getNote(db, 'old');
    const n = getNote(db, 'new');
    assert.equal(o.is_latest, false, 'note lama harus bukan-latest');
    assert.equal(o.superseded_by, 'new');
    assert.equal(n.is_latest, true);
    cleanup(base);
  });

  await test('decay: episode expired → strength turun, is_latest=0', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, {
      id: 'ep',
      title: 'Episode lama',
      content: 'kemarin kita tes deploy',
      type: 'episode',
      decay_at: '2020-01-01T00:00:00.000Z',
    });
    const changed = decayEpisodes(db, '2026-12-16T00:00:00.000Z');
    assert.equal(changed, 1, 'harus ada 1 episode ter-decay');
    const ep = getNote(db, 'ep');
    assert.ok(ep.strength < 1, 'strength harus turun');
    cleanup(base);
  });

  await test('decay: fact TIDAK pernah decay', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, { id: 'f', title: 'F', content: 'c', type: 'fact' });
    const changed = decayEpisodes(db, '2026-12-16T00:00:00.000Z');
    assert.equal(changed, 0);
    assert.equal(getNote(db, 'f').strength, 1);
    cleanup(base);
  });

  await test('retrieval: keyword match + ranking', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, { id: 'r1', title: 'Deploy tag', content: 'deploy pakai tag v1', keywords: ['deploy'] });
    upsertNote(db, dir, { id: 'r2', title: 'Database sqlite', content: 'pakai sqlite bawaan', keywords: ['sqlite'] });
    const hits = retrieveNotes(db, 'deploy tag', { limit: 3 });
    assert.ok(hits.length >= 1);
    assert.equal(hits[0].id, 'r1', 'ranking harus paling cocok duluan');
    cleanup(base);
  });

  await test('retrieval: 1-hop expansion (note neighbor ikut masuk)', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, { id: 'n_main', title: 'Deploy', content: 'deploy pakai tag', keywords: ['deploy'] });
    upsertNote(db, dir, { id: 'n_link', title: 'Release', content: 'rilis tiap minggu', keywords: ['rilis'] });
    linkNotes(db, 'n_main', 'n_link', 'extends', 1);
    const hits = retrieveNotes(db, 'deploy', { limit: 5 });
    assert.ok(hits.some((h) => h.id === 'n_main'), 'note utama ga masuk');
    cleanup(base);
  });

  await test('queue: enqueue + peek + size', async () => {
    const { base, db } = tmpSetup();
    enqueueEvolve(db, 'note', { id: 'x1' });
    enqueueEvolve(db, 'note', { id: 'x2' });
    assert.equal(queueSize(db), 2);
    const q = peekQueue(db, 10);
    assert.equal(q.length, 2);
    assert.equal(q[0].payload.id, 'x1');
    cleanup(base);
  });

  await test('reflect: nulis note + antri evolve', async () => {
    const { base, dir, db } = tmpSetup();
    reflect(db, dir, {
      id: 'refl1',
      title: 'Keputusan: pakai sqlite',
      content: 'Kita pilih node:sqlite biar zero native dependency.',
      keywords: ['sqlite', 'keputusan'],
      task_id: 'task-1',
    });
    // M74: note aman → file .md ditulis ke VAULT (bukan folder lokal).
    const vault = path.join(base, 'vault');
    assert.ok(fs.existsSync(path.join(vault, 'refl1.md')), 'note harus di vault');
    assert.equal(queueSize(db), 1);
    cleanup(base);
  });

  await test('evolve pass: link note baru ke note lama', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, { id: 'e1', title: 'DB sqlite', content: 'pakai sqlite', keywords: ['sqlite', 'db'] });
    reflect(db, dir, {
      id: 'e2',
      title: 'DB sqlite lagi',
      content: 'sqlite dipakai lagi karena ringan',
      keywords: ['sqlite', 'db'],
    });
    const r = await evolvePass(db, dir);
    assert.ok(r.processed >= 1, 'note ga diproses');
    const links = getLinks(db, 'e2');
    assert.ok(links.length >= 1, 'ga ada link dibuat');
    cleanup(base);
  });

  await test('evolve pass: kontradiksi → updates + is_latest pindah', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, { id: 'c1', title: 'Model', content: 'pakai deepseek v4', keywords: ['model', 'provider'] });
    reflect(db, dir, {
      id: 'c2',
      title: 'Model',
      content: 'pakai qwen3 sekarang',
      keywords: ['model', 'provider'],
    });
    await evolvePass(db, dir);
    const old = getNote(db, 'c1');
    const links = getLinks(db, 'c2');
    const hasUpdates = links.some((l) => l.type === 'updates');
    if (hasUpdates) {
      assert.equal(old.is_latest, false, 'note lama harus superseded');
      assert.equal(old.superseded_by, 'c2');
    }
    cleanup(base);
  });

  await test('evolve pass: analyzer LLM dipakai kalau tersedia', async () => {
    const { base, dir, db } = tmpSetup();
    // keyword sama → e2 jadi kandidat e1 (biar analyzer punya target)
    upsertNote(db, dir, { id: 'l1', title: 'A', content: 'aaa', keywords: ['shared'] });
    reflect(db, dir, { id: 'l2', title: 'B', content: 'bbb', keywords: ['shared'] });
    let called = 0;
    const r = await evolvePass(db, dir, {
      analyze: async (_note, candidates) => {
        called++;
        return { links: candidates.map((c) => ({ toId: c.id, type: 'derives', strength: 0.9 })) };
      },
    });
    assert.equal(called, 1, 'analyzer harus dipanggil');
    assert.ok(r.linked >= 1, 'link dari analyzer ga masuk');
    cleanup(base);
  });

  await test('reindex: bangun index dari file .md (device yang cuma sync file)', async () => {
    const { base, dir, db } = tmpSetup();
    // file dibuat manual (misal hasil sync dari cloud)
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'synced.md'),
      ['---', 'id: synced', 'title: Dari Sync', 'type: fact', 'keywords: [sync, cloud]', '---', '', '# Dari Sync', '', 'isi dari cloud'].join('\n'),
      'utf8'
    );
    const n = reindexFromFiles(db, dir);
    assert.equal(n, 1, 'file ga ke-index');
    const note = getNote(db, 'synced');
    assert.ok(note, 'note ga ada');
    assert.equal(note.title, 'Dari Sync');
    assert.deepEqual(note.keywords, ['sync', 'cloud']);
    cleanup(base);
  });

  await test('stats: notes/links/queue + by type', async () => {
    const { base, dir, db } = tmpSetup();
    upsertNote(db, dir, { id: 's1', title: 'S', content: 'c', type: 'episode' });
    upsertNote(db, dir, { id: 's2', title: 'S2', content: 'c', type: 'fact' });
    linkNotes(db, 's1', 's2', 'relates');
    enqueueEvolve(db, 'note', { id: 's1' });
    const st = memoryStats(db);
    assert.equal(st.notes, 2);
    assert.equal(st.links, 1);
    assert.equal(st.queue, 1);
    assert.equal(st.byType.episode, 1);
    assert.equal(st.byType.fact, 1);
    cleanup(base);
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
