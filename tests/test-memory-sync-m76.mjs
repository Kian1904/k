/**
 * test-memory-sync-m76.mjs — M76: bundle export/import untuk sync note.
 *
 * Kontrak: file .md = sumber kebenaran yang portable; db = index rebuildable.
 * Sync = tukar file, bukan db. Note ber-secret (lokal) ga ikut ke bundle.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  exportNotes,
  serializeBundle,
  parseBundle,
  importNotes,
  diffBundles,
} from '../src/core/memory-sync.ts';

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

function withVault(fn) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-sync-'));
  const prevVault = process.env.K_MEMORY_VAULT;
  const prevHome = process.env.HOME;
  process.env.HOME = base;
  process.env.K_MEMORY_VAULT = path.join(base, 'vault');
  try {
    return fn(base);
  } finally {
    if (prevVault === undefined) delete process.env.K_MEMORY_VAULT;
    else process.env.K_MEMORY_VAULT = prevVault;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function main() {
  await test('export: note di vault ikut, bundle valid', async () => {
    await withVault((base) => {
      const vault = path.join(base, 'vault');
      fs.mkdirSync(vault, { recursive: true });
      fs.writeFileSync(path.join(vault, 'n1.md'), '---\nid: n1\n---\n\n# N1\n\nisi', 'utf8');
      const b = exportNotes();
      assert.equal(b.notes.length, 1);
      assert.equal(b.notes[0].file, 'n1.md');
      assert.ok(b.notes[0].content.includes('isi'));
      const parsed = parseBundle(serializeBundle(b));
      assert.equal(parsed.notes.length, 1);
    });
  });

  await test('export: note LOKAL (secret) ga ikut kalau includeLocal=false', async () => {
    await withVault((base) => {
      const vault = path.join(base, 'vault');
      const local = path.join(base, '.kian_data', 'memory');
      fs.mkdirSync(vault, { recursive: true });
      fs.mkdirSync(local, { recursive: true });
      fs.writeFileSync(path.join(vault, 'aman.md'), '---\nid: aman\n---\n\naman', 'utf8');
      fs.writeFileSync(path.join(local, 'rahasia.md'), '---\nid: rahasia\n---\n\nrahasia', 'utf8');
      const tanpa = exportNotes({ includeLocal: false });
      assert.equal(tanpa.notes.length, 1, 'note lokal ga boleh ikut');
      assert.ok(!tanpa.notes.some((n) => n.file === 'rahasia.md'));
      const dengan = exportNotes({ includeLocal: true });
      assert.equal(dengan.notes.length, 2);
    });
  });

  await test('parse: bundle rusak → throw dengan pesan jelas', async () => {
    assert.throws(() => parseBundle('bukan json'), /JSON valid/);
    assert.throws(() => parseBundle('{}'), /notes/);
  });

  await test('parse: path traversal di-drop (nama file dibersihkan)', async () => {
    const b = parseBundle(
      JSON.stringify({ notes: [{ file: '../../evil.md', content: 'x' }, { file: 'ok.md', content: 'y' }] })
    );
    assert.equal(b.notes.length, 2);
    assert.ok(!b.notes.some((n) => n.file.includes('..')), 'nama file harus bersih');
    assert.ok(b.notes.some((n) => n.file === 'evil.md'), 'basename tetap dipakai');
  });

  await test('import: tulis file + idempoten (skipped kalau sama)', async () => {
    await withVault((base) => {
      const src = path.join(base, 'src');
      fs.mkdirSync(src, { recursive: true });
      fs.writeFileSync(path.join(src, 'n1.md'), '---\nid: n1\n---\n\nisi', 'utf8');
      const bundle = parseBundle(JSON.stringify({ notes: [{ file: 'n1.md', content: '---\nid: n1\n---\n\nisi' }] }));
      const dst = path.join(base, 'dst');
      const r1 = importNotes(bundle, dst);
      assert.equal(r1.written, 1);
      assert.equal(r1.skipped, 0);
      assert.ok(fs.existsSync(path.join(dst, 'n1.md')));
      const r2 = importNotes(bundle, dst);
      assert.equal(r2.written, 0, 'file sama ga ditulis ulang');
      assert.equal(r2.skipped, 1);
    });
  });

  await test('import: file berubah → ditimpa', async () => {
    await withVault((base) => {
      const dst = path.join(base, 'dst');
      importNotes(parseBundle(JSON.stringify({ notes: [{ file: 'n1.md', content: 'lama' }] })), dst);
      const r = importNotes(parseBundle(JSON.stringify({ notes: [{ file: 'n1.md', content: 'baru' }] })), dst);
      assert.equal(r.written, 1);
      assert.equal(fs.readFileSync(path.join(dst, 'n1.md'), 'utf8'), 'baru');
    });
  });

  await test('diff: added / changed / removed terdeteksi', async () => {
    const a = parseBundle(
      JSON.stringify({ notes: [{ file: 'x.md', content: '1' }, { file: 'y.md', content: '2' }] })
    );
    const b = parseBundle(
      JSON.stringify({ notes: [{ file: 'y.md', content: '2' }, { file: 'z.md', content: '3' }] })
    );
    const d = diffBundles(a, b);
    assert.deepEqual(d.added, ['z.md']);
    assert.deepEqual(d.removed, ['x.md']);
    assert.deepEqual(d.changed, []);
  });

  await test('roundtrip: export → serialize → parse → import = sama', async () => {
    await withVault((base) => {
      const vault = path.join(base, 'vault');
      fs.mkdirSync(vault, { recursive: true });
      const content = '---\nid: rt\ntitle: Round Trip\n---\n\n# Round Trip\n\nisi penting';
      fs.writeFileSync(path.join(vault, 'rt.md'), content, 'utf8');
      const b = exportNotes();
      const parsed = parseBundle(serializeBundle(b));
      const dst = path.join(base, 'dst');
      importNotes(parsed, dst);
      assert.equal(fs.readFileSync(path.join(dst, 'rt.md'), 'utf8'), content);
    });
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
