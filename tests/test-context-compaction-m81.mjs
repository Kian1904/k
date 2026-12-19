/**
 * test-context-compaction-m81.mjs — M81: context compaction v2.
 *
 * Bug yang dibenerin:
 *   1. distill.js baca `r.task` (kolomnya `content`) → "task: undefined".
 *   2. Digest ga dipotong → prompt raksasa.
 *   3. Cuma 1 ronde → conversations 500 cuma kepotong 100.
 *   4. Ringkasan kosong → baris tetap dihapus (data hilang).
 *   5. `getConversation(threadId, 10)` ambil 10 PERTAMA (ORDER BY id ASC) —
 *      context casual chat jadi pesan LAMA, bukan yang terbaru.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m81-'));
process.env.HOME = TMP;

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
  const db = await import('../src/db.ts');
  const { buildDigest, distillIfNeeded } = await import('../src/distill.js');
  const { buildCasualHistoryText } = await import('../src/run-casual.js');

  await test('buildDigest: pakai content, bukan task (bug task: undefined)', async () => {
    const d = buildDigest([
      { role: 'assistant', content: 'isi langkah penting', action_type: 'edit', reasoning: 'alasan', approved: null },
    ]);
    assert.ok(d.includes('isi langkah penting'), 'content ikut di digest');
    assert.ok(!d.includes('undefined'), 'tidak ada undefined');
    assert.ok(d.includes('role: assistant'), 'role ikut');
    assert.ok(d.includes('action: edit'), 'action ikut');
  });

  await test('buildDigest: dipotong per baris + total dibatasi', async () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({
      role: 'assistant',
      content: 'X'.repeat(5000) + ` ${i}`,
      action_type: 'edit',
      reasoning: 'R'.repeat(1000),
    }));
    const d = buildDigest(rows);
    assert.ok(d.length <= 12100, `digest ${d.length} <= 12000 (+1 newline)`);
    for (const line of d.split('\n')) {
      assert.ok(line.length < 500, `baris digest harus kepotong: ${line.length}`);
    }
  });

  await test('getRecentConversation: ambil N TERAKHIR, urut kronologis', async () => {
    const tid = db.createThread('recent test');
    for (let i = 1; i <= 20; i++) db.logStep({ threadId: tid, role: 'user', content: `msg ${i}` });
    const recent = db.getRecentConversation(tid, 10);
    assert.equal(recent.length, 10);
    assert.equal(recent[0].content, 'msg 11', 'harus mulai dari msg 11');
    assert.equal(recent[9].content, 'msg 20', 'harus berakhir msg 20');
  });

  await test('getConversation (lama) tetap ambil awal — ga diubah buat kompat', async () => {
    const tid = db.createThread('old test');
    for (let i = 1; i <= 20; i++) db.logStep({ threadId: tid, role: 'user', content: `o ${i}` });
    const old = db.getConversation(tid, 10);
    assert.equal(old[0].content, 'o 1');
  });

  await test('distill: loop sampai di bawah threshold (bukan cuma 1 ronde)', async () => {
    const tid = db.createThread('distill loop');
    for (let i = 0; i < 450; i++) db.logStep({ threadId: tid, role: 'assistant', content: `isi ${i}`, actionType: 'edit' });
    const before = db.countConversations();
    assert.ok(before > 400, `precondition: ${before}`);
    let calls = 0;
    const res = await distillIfNeeded(async () => {
      calls++;
      return 'ringkasan pola X';
    });
    assert.ok(calls >= 2, `askFn dipanggil >1 kali (ronde), dapat ${calls}`);
    assert.ok(res.distilled >= 200, `distilled >= 200, dapat ${res.distilled}`);
    assert.ok(db.countConversations() <= 200, `sisa <= 200, dapat ${db.countConversations()}`);
  });

  await test('distill: ringkasan kosong → baris TIDAK dihapus', async () => {
    const before = db.countConversations();
    // Isi di bawah threshold supaya bisa dikontrol: pindahkan ke thread lain dulu.
    const tid = db.createThread('empty summary');
    // biar count > threshold, tambah manual banyak baris
    for (let i = 0; i < 250; i++) db.logStep({ threadId: tid, role: 'assistant', content: `e ${i}` });
    const beforeN = db.countConversations();
    const res = await distillIfNeeded(async () => '   ');
    assert.equal(res.distilled, 0, 'tidak ada yang dihapus');
    assert.equal(db.countConversations(), beforeN, 'jumlah baris tetap');
  });

  await test('distill: digest di prompt pakai content (bukan undefined)', async () => {
    const tid = db.createThread('prompt content');
    for (let i = 0; i < 250; i++) db.logStep({ threadId: tid, role: 'assistant', content: `konten penting ${i}`, actionType: 'edit' });
    let prompt = '';
    await distillIfNeeded(async (sys, user) => {
      prompt = user;
      return 'ok';
    });
    assert.ok(prompt.includes('konten penting'), 'content ada di prompt');
    assert.ok(!prompt.includes('undefined'), 'tidak ada undefined di prompt');
  });

  await test('buildCasualHistoryText: pesan dipotong per-item + total dibatasi', async () => {
    const hist = Array.from({ length: 10 }, (_, i) => ({
      role: 'assistant',
      content: `pesan ${i} ` + 'Y'.repeat(5000),
    }));
    const text = buildCasualHistoryText(hist);
    assert.ok(text.length <= 4100, `total ${text.length} dibatasi`);
    assert.ok(text.includes('pesan 9'), 'pesan TERBARU ikut');
    assert.ok(!text.includes('pesan 0'), 'pesan lama kepotong kalau ga muat');
  });

  await test('buildCasualHistoryText: history kosong → string kosong', async () => {
    assert.equal(buildCasualHistoryText([]), '');
    assert.equal(buildCasualHistoryText(null), '');
  });

  await test('repl: casual pakai getRecentConversation (bukan getConversation)', async () => {
    const src = fs.readFileSync('src/repl.js', 'utf8');
    assert.ok(
      src.includes('runCasual(instruction, getRecentConversation(threadId, 10)'),
      'casual history harus pakai getRecentConversation',
    );
  });

  await test('telegram-bot: default history pakai getRecentConversation', async () => {
    const src = fs.readFileSync('src/telegram-bot.js', 'utf8');
    assert.ok(src.includes('getConversation: getConv = getRecentConversation'), 'default getRecentConversation');
  });

  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
