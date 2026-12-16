/**
 * test-config-store.mjs — M70: mini-YAML parser + routing config (WS-4 T2).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseMiniYaml, stringifyMiniYaml, readRoutingConfig, writeRoutingConfig } from '../src/config-store.ts';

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
  await test('parse: nested dict + list + scalar + komentar', async () => {
    const doc = parseMiniYaml([
      '# komentar atas',
      'routing:',
      '  primary: nvidia   # inline komentar',
      '  cascade:',
      '    - nvidia',
      '    - xkiro',
      'models:',
      '  xkiro: deepseek-v4-pro',
      "  gemini: '3.1-flash-lite'",
    ].join('\n'));
    assert.equal(doc.routing.primary, 'nvidia');
    assert.deepEqual(doc.routing.cascade, ['nvidia', 'xkiro']);
    assert.equal(doc.models['xkiro'], 'deepseek-v4-pro');
    assert.equal(doc.models['gemini'], '3.1-flash-lite');
  });

  await test('parse: bool + number coercion', async () => {
    const doc = parseMiniYaml('a: true\nb: false\nc: 42\nd: hello');
    assert.equal(doc.a, true);
    assert.equal(doc.b, false);
    assert.equal(doc.c, 42);
    assert.equal(doc.d, 'hello');
  });

  await test('parse: error jelas untuk struktur rusak', async () => {
    // "just a word" tanpa colon → error key: value
    assert.throws(() => parseMiniYaml('just a word'), /key: value/);
    // list item paling awal (tanpa key sama sekali) → error list item
    assert.throws(() => parseMiniYaml('- orphan'), /list item/);
  });

  await test('roundtrip: stringify → parse = data sama', async () => {
    const orig = {
      routing: { primary: 'nvidia', cascade: ['nvidia', 'xkiro', 'gemini'] },
      models: { xkiro: 'deepseek-v4-pro', nvidia: 'laguna' },
    };
    const text = stringifyMiniYaml(orig);
    const back = parseMiniYaml(text);
    assert.deepEqual(back, orig);
  });

  await test('readRoutingConfig: file ga ada → null', async () => {
    assert.equal(readRoutingConfig('/tmp/definitely-not-exist-config.yaml'), null);
  });

  await test('write+read: patch primary & models tersimpan', async () => {
    const tmp = path.join(os.tmpdir(), `kian-config-test-${Date.now()}.yaml`);
    writeRoutingConfig({ primary: 'xkiro', cascade: ['xkiro', 'gemini'] }, tmp);
    writeRoutingConfig({ primary: 'nvidia', models: { groq: 'llama-4' } }, tmp);
    const cfg = readRoutingConfig(tmp);
    assert.equal(cfg.primary, 'nvidia');                       // patch kedua menang
    assert.deepEqual(cfg.cascade, ['xkiro', 'gemini']);        // cascade pertama ke-preserve
    assert.equal(cfg.models['groq'], 'llama-4');               // model merge
    fs.unlinkSync(tmp);
  });

  await test('readRoutingConfig: config lengkap terbaca bener', async () => {
    const tmp = path.join(os.tmpdir(), `kian-config-full-${Date.now()}.yaml`);
    fs.writeFileSync(tmp, [
      'routing:',
      '  primary: nvidia',
      '  cascade:',
      '    - nvidia',
      '    - xkiro',
      'models:',
      '  xkiro: deepseek-v4-pro',
      '  nvidia: laguna',
    ].join('\n'));
    const cfg = readRoutingConfig(tmp);
    assert.equal(cfg.primary, 'nvidia');
    assert.deepEqual(cfg.cascade, ['nvidia', 'xkiro']);
    assert.equal(cfg.models['nvidia'], 'laguna');
    fs.unlinkSync(tmp);
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
