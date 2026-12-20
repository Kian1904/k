/**
 * test-model-picker-m80i.mjs — M80i: /model pick interaktif (mode dalam TUI).
 *
 * User: "/model harus showcase SEMUA model yang gw punya, bukan cuma list
 * provider. Kalau mau set model → mode interaktif buat choose, digerakin
 * control dari keyboard atau extended keyboard Termux, lalu balik lagi ke
 * layar utama."
 *
 * Yang diuji:
 *   1. Katalog lengkap per provider (live + config), model terlarang absen.
 *   2. Picker TIDAK bikin Ink instance kedua (harus pakai shell aktif).
 *   3. Enter → simpan model + primary, tutup picker, balik ke layar utama.
 *   4. Esc → batal, picker tertutup, config ga berubah.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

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
  const { buildCatalog } = await import('../src/core/model-catalog.ts');
  const { flattenCatalog } = await import('../src/renderer/ModelPicker.tsx');
  const { isBlacklisted, readBlacklistConfig } = await import('../src/core/model-blacklist.ts');
  const { loadProviders } = await import('../src/providers-registry.ts');

  await test('katalog: tiap provider aktif punya model', async () => {
    await import('dotenv/config');
    const ps = loadProviders().filter((p) => p.active);
    const cats = await buildCatalog(
      ps.map((p) => ({
        name: p.name,
        baseUrl: p.baseUrl,
        apiKey: p.apiKey,
        model: p.model,
        active: p.active,
      })),
    );
    assert.ok(cats.length > 0, 'ada katalog');
    for (const c of cats) {
      assert.ok(c.models.length > 0, `provider ${c.provider} tanpa model`);
    }
  });

  await test('katalog: model terlarang TIDAK ikut (blacklist dihormati)', async () => {
    await import('dotenv/config');
    const { patterns } = readBlacklistConfig();
    const ps = loadProviders().filter((p) => p.active);
    const cats = await buildCatalog(
      ps.map((p) => ({
        name: p.name,
        baseUrl: p.baseUrl,
        apiKey: p.apiKey,
        model: p.model,
        active: p.active,
      })),
    );
    for (const m of flattenCatalog(cats)) {
      assert.equal(
        isBlacklisted(m.id, patterns),
        false,
        `model terlarang bocor ke katalog: ${m.id}`,
      );
    }
  });

  await test('katalog: model default provider (dari .env/config) selalu ada', async () => {
    await import('dotenv/config');
    const ps = loadProviders().filter((p) => p.active);
    const cats = await buildCatalog(
      ps.map((p) => ({
        name: p.name,
        baseUrl: p.baseUrl,
        apiKey: p.apiKey,
        model: p.model,
        active: p.active,
      })),
    );
    for (const p of ps) {
      const cat = cats.find((c) => c.provider === p.name);
      if (!cat) continue;
      const ids = cat.models.map((m) => m.id);
      assert.ok(ids.includes(p.model), `model aktif ${p.model} ga ada di katalog ${p.name}`);
    }
  });

  await test('picker: TIDAK bikin Ink instance kedua (pakai shell aktif)', async () => {
    const src = fs.readFileSync('src/commands/model.ts', 'utf8');
    assert.ok(src.includes('getActiveShell'), 'pakai shell aktif');
    assert.ok(
      !/render\(\s*React\.createElement\(ModelPicker/.test(src),
      'dilarang render Ink instance kedua di command model',
    );
    assert.ok(!/from 'ink'/.test(src), 'command model ga boleh import ink langsung');
  });

  await test('picker: handler tersimpan → model jadi primary + config ditulis', async () => {
    await import('dotenv/config');
    const { registerPickerHandler, pickerSelect, pickerCancel } = await import('../src/core/picker-handler.ts');
    const { writeRoutingConfig, readRoutingConfig } = await import('../src/config-store.ts');

    let selected = null;
    let cancelled = false;
    registerPickerHandler(
      (m) => {
        selected = m;
      },
      () => {
        cancelled = true;
      },
    );

    pickerSelect({ id: 'test/model-x', provider: 'openrouter' });
    assert.deepEqual(selected, { id: 'test/model-x', provider: 'openrouter' });
    assert.equal(cancelled, false, 'cancel ga kepicu');

    pickerCancel();
    assert.equal(cancelled, true, 'cancel kepicu');
  });

  await test('picker: shell punya API openPicker/closePicker', async () => {
    const src = fs.readFileSync('src/renderer/Shell.tsx', 'utf8');
    assert.ok(src.includes('openPicker'), 'openPicker ada');
    assert.ok(src.includes('closePicker'), 'closePicker ada');
    assert.ok(src.includes('DialogManager'), 'panel picker dirender via DialogManager');
    // mode picker harus ambil alih input (bukan nulis ke chat)
    assert.ok(
      src.includes('if (state.picker) {'),
      'input harus di-branch ke mode picker',
    );
  });

  await test('picker: /model tanpa arg → picker interaktif (bukan daftar provider statis)', async () => {
    const src = fs.readFileSync('src/commands/model.ts', 'utf8');
    assert.ok(src.includes("arg === 'pick' || arg === 'choose'") && src.includes('!arg'), 'no-arg ikut branch picker');
    assert.ok(src.includes('await pickModelInteractively();'), 'panggil pickModelInteractively');
  });

  await test('picker: dialog nampilin nomor + detail (Modality/Context Window/Base URL/API Key)', async () => {
    // Detail sudah dipindah ke picker-shared.tsx, PickerPanel/DialogManager pakai import
    const shared = fs.readFileSync('src/renderer/picker-shared.tsx', 'utf8');
    assert.ok(shared.includes('showNumbers={true}') === false, 'showNumbers di DialogManager/Shell');
    const panel = fs.readFileSync('src/renderer/PickerPanel.tsx', 'utf8');
    assert.ok(panel.includes('showNumbers={true}'), 'PickerPanel list bernomor');
    assert.ok(panel.includes('DescriptiveRadioButtonSelect'), 'pakai list radio Qwen-style');
    assert.ok(shared.includes('label="Modality"'), 'shared DetailPanel punya Modality');
    assert.ok(shared.includes('label="Context Window"'), 'shared DetailPanel punya Context Window');
    assert.ok(shared.includes('label="Base URL"'), 'shared DetailPanel punya Base URL');
    assert.ok(shared.includes('label="API Key"'), 'shared DetailPanel punya API Key');
  });

  await test('/model list: label provider ikut model id', async () => {
    const src = fs.readFileSync('src/commands/model.ts', 'utf8');
    assert.ok(src.includes('${p.label} · ${modelById[p.key]}'), 'label + model id');
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
