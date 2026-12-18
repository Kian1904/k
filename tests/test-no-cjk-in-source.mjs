/**
 * test-no-cjk-in-source.mjs — Guard: source code & komentar harus bahasa Indonesia/Inggris.
 *
 * bukan artifact dari generator token (mis. kata Mandarin nyasar) yang nyasar
 * ke komentar kode. Komponen yang diuji (nama model, prompt, output user)
 * bisa mengandung karakter apa saja — jadi guard ini cuma menyasar
 * src/ (kode produksi) dan komentar di tests, bukan data fixture.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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

/** CJK Unified Ideographs + CJK punctuation + fullwidth forms. */
const CJK = /[\u4e00-\u9fff\u3400-\u4dbf\u3000-\u303f\uff00-\uffef]/;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      walk(p, out);
    } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)) {
      out.push(p);
    }
  }
  return out;
}

async function main() {
  const files = walk('src');

  await test('src/: tidak ada aksara CJK di kode produksi', async () => {
    const hits = [];
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      content.split('\n').forEach((line, i) => {
        if (CJK.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 80)}`);
      });
    }
    assert.equal(hits.length, 0, `CJK ditemukan:\n${hits.slice(0, 10).join('\n')}`);
  });

  await test('tests/: komentar tanpa CJK (fixture data dikecualikan)', async () => {
    const hits = [];
    for (const f of walk('tests')) {
      const content = fs.readFileSync(f, 'utf8');
      content.split('\n').forEach((line, i) => {
        const t = line.trim();
        // Fixture data (string literal unicode) diizinkan — yg dicek komentar.
        if (!t.startsWith('*') && !t.startsWith('//')) return;
        if (CJK.test(t)) hits.push(`${f}:${i + 1}: ${t.slice(0, 80)}`);
      });
    }
    assert.equal(hits.length, 0, `CJK di komentar:\n${hits.slice(0, 10).join('\n')}`);
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
