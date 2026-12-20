/**
 * test-model-picker-qwen-parity.mjs — M80i: parity picker KIAN vs Qwen Code.
 *
 * Sumber kebenaran: QwenLM/qwen-code
 *   packages/cli/src/ui/components/ModelDialog.tsx
 *   packages/cli/src/ui/components/shared/BaseSelectionList.tsx
 *   packages/cli/src/ui/components/shared/DescriptiveRadioButtonSelect.tsx
 *   packages/cli/src/ui/hooks/useSelectionList.tsx
 *
 * Yang diuji (parity, bukan nebak):
 *   1. List radio bernomor (cursor '›' + nomor urut).
 *   2. Window scroll: cursor selalu keliatan.
 *   3. Detail panel: Modality / Context Window / Base URL / API Key.
 *   4. Format ctx pakai en-US locale + " tokens" (formatContextWindow Qwen).
 *   5. Numeric quick-select: ketik "3" → item ke-3.
 *   6. Height-aware: dialog pendek → item dikecilkan + detail panel disembunyikan.
 *   7. Model terlarang (blacklist) tidak pernah tampil.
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
  const shellSrc = fs.readFileSync('src/renderer/Shell.tsx', 'utf8');
  const listSrc = fs.readFileSync('src/renderer/SelectionList.tsx', 'utf8');
  const pickerSrc = fs.readFileSync('src/renderer/ModelPicker.tsx', 'utf8');
  const dialogSrc = fs.readFileSync('src/renderer/DialogManager.tsx', 'utf8');
  const sharedSrc = fs.readFileSync('src/renderer/picker-shared.tsx', 'utf8');

  await test('parity: list radio bernomor (cursor › + nomor)', async () => {
    assert.ok(listSrc.includes("isSelected ? '›' : ' '"), "cursor '›' ala Qwen");
    assert.ok(listSrc.includes('showNumbers'), 'nomor urut ada');
    assert.ok(listSrc.includes('itemNumberText'), 'nomor item dirender');
    assert.ok(listSrc.includes('padStart(numberColumnWidth)'), 'nomor rata kolom');
  });

  await test('parity: window scroll (getScrollOffsetForIndex)', async () => {
    assert.ok(listSrc.includes('getScrollOffsetForIndex'), 'fungsi scroll offset');
    assert.ok(
      listSrc.includes('activeIndex >= scrollOffset + maxItemsToShow'),
      'cursor di luar window → geser scroll',
    );
  });

  await test('parity: detail panel Modality/Context Window/Base URL/API Key', async () => {
    for (const label of ['Modality', 'Context Window', 'Base URL', 'API Key']) {
      assert.ok(sharedSrc.includes(`label="${label}"`), `detail row ${label} di picker-shared`);
    }
  });

  await test('parity: formatContextWindow = en-US + " tokens"', async () => {
    assert.ok(
      sharedSrc.includes("size.toLocaleString('en-US')") && sharedSrc.includes('tokens'),
      'format ctx ala Qwen',
    );
  });

  await test('parity: numeric quick-select (ketik "3" → item ke-3)', async () => {
    assert.ok(shellSrc.includes('/^[0-9]$/'), 'digit dibaca');
    assert.ok(shellSrc.includes('Number.parseInt(buf, 10) - 1'), 'index 1-based → 0-based');
    assert.ok(shellSrc.includes('numBuf'), 'buffer multi-digit');
  });

  await test('parity: height-aware (compact dialog)', async () => {
    assert.ok(pickerSrc.includes('MODEL_DIALOG_FIXED_ROWS'), 'fixed rows ala Qwen');
    assert.ok(pickerSrc.includes('compactDialog'), 'mode compact');
    assert.ok(
      pickerSrc.includes('availableHeight'),
      'height dari terminal',
    );
  });

  await test('parity: max 10 item per window (MAX_MODEL_ITEMS_TO_SHOW)', async () => {
    assert.ok(pickerSrc.includes('MAX_MODEL_ITEMS_TO_SHOW = 10'), 'batas 10 item');
  });

  await test('parity: DetailRow label minWidth 16', async () => {
    assert.ok(sharedSrc.includes('minWidth={16}'), 'label kolom 16 ala Qwen (picker-shared.tsx)');
  });

  await test('blacklist: model terlarang tidak pernah tampil di picker', async () => {
    const { isBlacklisted, readBlacklistConfig } = await import('../src/core/model-blacklist.ts');
    const { buildCatalog } = await import('../src/core/model-catalog.ts');
    const { flattenCatalog } = await import('../src/renderer/ModelPicker.tsx');
    const { loadProviders } = await import('../src/providers-registry.ts');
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
      assert.equal(isBlacklisted(m.id, patterns), false, `model terlarang bocor: ${m.id}`);
    }
  });

  await test('referensi: CREDIT Qwen Code di header file', async () => {
    assert.ok(
      pickerSrc.includes('QwenLM/qwen-code') && pickerSrc.includes('Apache-2.0'),
      'sumbercredited di header',
    );
    assert.ok(
      listSrc.includes('QwenLM/qwen-code') || listSrc.includes('Google LLC'),
      'sumbercredited di SelectionList',
    );
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
