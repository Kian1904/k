// M63: oracle compaction JS vs Go — hasil harus IDENTIK.
//
// Ini pembuktian utama bahwa port Go setara: bukan "mirip", tapi sama byte-per-byte
// dengan versi JS. Fallback JS tetap diuji, jadi test ini lolos walau binary Go
// tidak ada (dengan catatan tercetak).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-compaction-oracle-'));
process.env.HOME = TMP;

const {
  compactHistory, compactHistoryAsync, estimateTokens, goBridgeStatus,
} = await import('../src/context-compaction.js');
const {
  collectFiles, collectFilesAsync, buildIndex, findSymbolAsync, goBridgeStatus: idxStatus,
} = await import('../src/indexer.js');

let pass = 0, fail = 0;
const check = (l, c) => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}`));

const status = goBridgeStatus();
console.log(`  (bridge Go: ${status.available ? 'tersedia' : 'TIDAK ADA — fallback JS'})`);

// ── Helper: bandingkan hasil JS vs Go ────────────────────────────────────────
async function oracle(label, history, opts) {
  const js = compactHistory(history, opts);
  const go = await compactHistoryAsync(history, opts);
  const sameText = js.text === go.text;
  check(`${label}: text identik`, sameText);
  if (!sameText) {
    // tunjukkan titik beda pertama
    let i = 0;
    while (i < js.text.length && i < go.text.length && js.text[i] === go.text[i]) i++;
    console.log(`    beda di char ${i}: JS=${JSON.stringify(js.text.slice(i, i + 60))}`);
    console.log(`                      GO=${JSON.stringify(go.text.slice(i, i + 60))}`);
  }
  check(`${label}: compacted identik`, js.compacted === go.compacted);
  check(`${label}: summarized identik`, js.summarized === go.summarized);
  check(`${label}: originalLength identik`, js.originalLength === go.originalLength);
  check(`${label}: finalLength identik`, js.finalLength === go.finalLength);
  return { js, go };
}

// ── 1. Kosong ────────────────────────────────────────────────────────────────
await oracle('kosong', [], {});

// ── 2. Sedikit langkah ───────────────────────────────────────────────────────
await oracle('sedikit', [
  { action: 'read', target: 'a.js', content: 'isi a' },
  { action: 'edit', target: 'a.js', approved: true },
], { keepRecent: 8 });

// ── 3. Semua jenis action (biar tiap cabang summarizeEntry kena) ─────────────
const semuaAksi = [
  { action: 'read', target: 'a.js', content: 'x'.repeat(900) },
  { action: 'list_dir', target: 'src', listing: 'a\nb\nc\nd' },
  { action: 'chat', reply: 'halo ini balasan yang agak panjang biar kena slice 80' },
  { action: 'edit', target: 'b.js', approved: true },
  { action: 'write', target: 'c.js', approved: false },
  { action: 'append', target: 'd.js', approved: true },
  { action: 'mkdir', target: 'baru/', approved: true },
  { action: 'delete', target: 'e.js', approved: true },
  { action: 'rename', target: 'f.js', dest: 'g.js', approved: true },
  { action: 'move', target: 'h.js', dest: 'i/', approved: false },
  { action: 'bash', command: 'npm test -- --gagal', error: 'boom' },
  { action: 'bash', command: 'ls -la' },
  { action: 'web_search', query: 'cara kerja offline search di termux' },
  { action: 'web_fetch', url: 'https://example.com/a' },
  { action: 'mcp_call', tool: 'summarize' },
  { action: 'delegate', agent: 'researcher' },
  { action: 'user_condition', condition: '[RECOVERY: coba pendekatan lain] ' + 'q'.repeat(400) },
  { action: 'note', text: 'catatan penting ' + 'n'.repeat(300) },
  { action: 'aksi_aneh_tak_dikenal', target: 'z.js' },
  { action: 'read', target: 'kosong.js', content: '' },
  { action: 'list_dir', target: 'kosong', listing: '' },
];
await oracle('semua-aksi', semuaAksi, { keepRecent: 4 });

// ── 4. Entry dengan field absen / action hilang (jangan crash) ───────────────
await oracle('entry-kosong', [
  {}, { action: 'read' }, { target: 'tanpa-action' }, { action: null },
  ...semuaAksi.slice(0, 6),
], { keepRecent: 2 });

// ── 5. Banyak langkah → ringkasan ────────────────────────────────────────────
const many = [];
for (let i = 0; i < 60; i++) many.push({ action: 'read', target: `file${i}.js`, content: 'X'.repeat(3000) });
const rMany = await oracle('banyak-60', many, { keepRecent: 8 });
check('banyak: compacted true', rMany.go.compacted === true);
check('banyak: summarized 52', rMany.go.summarized === 52);
check('banyak: ada header ringkasan', rMany.go.text.includes('[RINGKASAN 52 LANGKAH AWAL]'));
check('banyak: langkah terakhir detail', rMany.go.text.includes('Langkah 60: READ file59.js'));

// ── 6. maxTotal ketat → dua tingkat pemotongan ───────────────────────────────
const huge = [];
for (let i = 0; i < 500; i++) huge.push({ action: 'read', target: `f${i}.js`, content: 'Y'.repeat(5000) });
const rHuge = await oracle('huge-maxTotal-10000', huge, { keepRecent: 8, maxTotal: 10000 });
check('huge: hormati maxTotal', rHuge.go.text.length <= 12000);
check('huge: sebut dipotong', rHuge.go.text.includes('dipotong'));

// ── 7. maxContent custom ─────────────────────────────────────────────────────
await oracle('maxContent-500', [
  { action: 'read', target: 'a.js', content: 'A'.repeat(5000) + 'B'.repeat(5000) },
  { action: 'read', target: 'b.js', content: 'C'.repeat(200) },
], { keepRecent: 8, maxContent: 500 });

// ── 8. KESETARAAN UTF-16: emoji & karakter astral ────────────────────────────
// JS .length/.slice berbasis UTF-16. Go harus sama, kalau tidak panjang & potongan beda.
const emoji = '😀🎉🚀'.repeat(50); // tiap emoji = 2 code unit
await oracle('utf16-emoji', [
  { action: 'read', target: 'a.js', content: emoji + 'x'.repeat(200) },
  { action: 'bash', command: 'echo ' + '🔥'.repeat(100) },
  { action: 'note', text: '🚨'.repeat(150) },
  { action: 'user_condition', condition: '✅'.repeat(200) },
], { keepRecent: 2 });
const emojiOnly = [{ action: 'read', target: 'e.js', content: '😀'.repeat(3000) }];
await oracle('utf16-emoji-truncate', emojiOnly, { keepRecent: 1, maxContent: 100 });

// estimateTokens juga pakai .length
const tokText = '😀'.repeat(100); // 200 code unit → ceil(200/4) = 50
check('estimateTokens: emoji dihitung per code unit', estimateTokens(tokText) === 50);

// ── 9. Fallback JS tetap benar (tanpa bridge) ────────────────────────────────
// compactHistory sinkron tidak pernah lewat Go — bandingkan dengan dirinya sendiri
// untuk memastikan refactor tidak mengubah perilaku.
const syncResult = compactHistory(many, { keepRecent: 8 });
check('fallback JS: compacted', syncResult.compacted);
check('fallback JS: summarized 52', syncResult.summarized === 52);

// ── 10. indexer: collectFilesAsync + findSymbolAsync ─────────────────────────
const files = collectFiles('src');
const filesGo = await collectFilesAsync('src');
check(`collectFiles: jumlah sama (${files.length})`, files.length === filesGo.length);
const setJs = new Set(files.map(f => path.resolve(f)));
const setGo = new Set(filesGo.map(f => path.resolve(f)));
let diff = 0;
for (const f of setJs) if (!setGo.has(f)) diff++;
for (const f of setGo) if (!setJs.has(f)) diff++;
check('collectFiles: isi set sama', diff === 0);

const q = 'build';
const jsFind = buildIndex(files).symbols.filter(s => s.name.toLowerCase().includes(q));
const goFind = await findSymbolAsync(files, q);
check(`findSymbolAsync('${q}'): jumlah sama`, jsFind.length === goFind.length);
const nameSetJs = new Set(jsFind.map(s => `${s.file}|${s.line}|${s.name}`));
let fdiff = 0;
for (const s of goFind) if (!nameSetJs.has(`${s.file}|${s.line}|${s.name}`)) fdiff++;
check('findSymbolAsync: isi set sama', fdiff === 0);
check('findSymbolAsync: case-insensitive', (await findSymbolAsync(files, 'BUILD')).length === jsFind.length);

console.log(`  (indexer bridge Go: ${idxStatus().available ? 'tersedia' : 'TIDAK ADA — fallback JS'})`);

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }

console.log(`\n=== HASIL GO-COMPACTION: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
