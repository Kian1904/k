diff --git a/src/core/execution/memory.ts b/src/core/execution/memory.ts
index a4b3aef..f85a810 100644
--- a/src/core/execution/memory.ts
+++ b/src/core/execution/memory.ts
@@ -8,7 +8,7 @@
 // Jadi keputusan agent bukan cuma baris DB: dia jadi note .md yang bisa
 // dibaca user di Obsidian, dan nantik di-link ke note lain + di-evolve.
 import { saveDecision } from '../../db.ts';
-import { openMemoryDb } from '../memory-graph.ts';
+import { linkNotes, openMemoryDb, resolveUpdates } from '../memory-graph.ts';
 import { reflect } from '../memory-evolve.ts';
 import { ensureDir, localDataDir, localNotesDir } from '../memory-paths.ts';
 import fs from 'node:fs';
@@ -45,10 +45,18 @@ function writeToGraph(key: string, value: string, context: string | undefined):
     const id = `${slug}-${hash(value)}`;
 
     // Note dengan key sama tapi value BERBEDA = update (supersede).
+    // Ambil SEMUA latest untuk key ini — loop remember bisa ninggalin
+    // beberapa note latest sekaligus untuk fakta yang sama.
     const existing = db
-      .prepare('SELECT id FROM memory_notes WHERE title = ? AND is_latest = 1 LIMIT 1')
-      .get(key) as { id?: string } | undefined;
-    const isUpdate = Boolean(existing?.id && existing.id !== id);
+      .prepare('SELECT id FROM memory_notes WHERE title = ? AND is_latest = 1')
+      .all(key) as Array<{ id?: string }>;
+    const oldIds = existing.map((r) => r.id).filter((x): x is string => Boolean(x) && x !== id);
+    const isUpdate = oldIds.length > 0;
+
+    // Remember identik (key + value sama persis, sudah latest): ga ada
+    // yang berubah. Tanpa ini, loop remember mengantri evolve berkali-kali
+    // untuk fakta yang sama.
+    if (!isUpdate && existing.some((r) => r.id === id)) return;
 
     reflect(db, notes, {
       id,
@@ -60,9 +68,21 @@ function writeToGraph(key: string, value: string, context: string | undefined):
       tags: isUpdate ? [] : ['decision'],
     });
 
-    // NOTE LAMA TIDAK ditulis ulang — nilai lamanya harus tetap utuh supaya
-    // "superseded" beneran berarti sejarah (is_latest=0 + superseded_by).
-    // Evolve pass yang nentuin link 'updates'-nya (lihat detectConflicts).
+    // Supersede LANGSUNG, jangan tunggu evolve pass. Evolve itu batch saat
+    // idle — recall berikutnya bisa datang sebelum evolve jalan, dan saat
+    // itu note lama + koreksi sama-sama is_latest=1, jadi model bisa milih
+    // nilai lama (regresi live 2026-12-21: koreksi warna favorit kalah).
+    // Key sama = sinyal update yang pasti, ga butuh analyzer buat mutusin.
+    // Evolve tetap jalan untuk link 'relates'/'extends' antar-fakta beda.
+    // NOTE LAMA TIDAK ditulis ulang — isinya tetap utuh sebagai sejarah
+    // (is_latest=0 + superseded_by).
+    for (const oldId of oldIds) {
+      resolveUpdates(db, id, oldId);
+      linkNotes(db, id, oldId, 'updates', 1);
+    }
+    // Upsert ga ngereset is_latest saat note lama yang pernah ke-supersede
+    // di-remember lagi — pastikan nilai yang barusan ditulis yang latest.
+    db.prepare('UPDATE memory_notes SET is_latest = 1, superseded_by = NULL WHERE id = ?').run(id);
   } catch {
     // best-effort: memory graph bukan syarat task sukses
   }
diff --git a/src/core/memory-evolve.ts b/src/core/memory-evolve.ts
index f8247c4..c416b93 100644
--- a/src/core/memory-evolve.ts
+++ b/src/core/memory-evolve.ts
@@ -249,7 +249,7 @@ function findCandidates(db: DatabaseSync, note: MemoryNote, limit: number): Memo
       .filter((t) => t.length >= 3)
   );
   const rows = db
-    .prepare('SELECT * FROM memory_notes WHERE id != ? AND is_latest = 1')
+    .prepare('SELECT rowid, * FROM memory_notes WHERE id != ? AND is_latest = 1')
     .all(note.id) as Record<string, unknown>[];
 
   const scored = rows
diff --git a/src/core/memory-graph.ts b/src/core/memory-graph.ts
index 5b3b2f1..a6a14a4 100644
--- a/src/core/memory-graph.ts
+++ b/src/core/memory-graph.ts
@@ -227,7 +227,7 @@ export function renderNoteFile(note: {
 
 /** Ambil satu note. */
 export function getNote(db: DatabaseSync, id: string): MemoryNote | null {
-  const row = db.prepare('SELECT * FROM memory_notes WHERE id = ?').get(id) as
+  const row = db.prepare('SELECT rowid, * FROM memory_notes WHERE id = ?').get(id) as
     | Record<string, unknown>
     | undefined;
   if (!row) return null;
@@ -237,6 +237,8 @@ export function getNote(db: DatabaseSync, id: string): MemoryNote | null {
 function rowToNote(row: Record<string, unknown>): MemoryNote {
   return {
     id: String(row.id),
+    // seq butuh `SELECT rowid, *` — `SELECT *` ga ngembaliin rowid, jadi
+    // seq selalu 0 dan tie-break same-ms di evolve/retrieval ga pernah jalan.
     seq: Number(row.rowid ?? 0),
     path: String(row.path),
     title: String(row.title),
@@ -392,7 +394,7 @@ export function retrieveNotes(
     .filter((t) => t.length >= 3);
 
   const rows = db
-    .prepare("SELECT * FROM memory_notes WHERE is_latest = 1")
+    .prepare("SELECT rowid, * FROM memory_notes WHERE is_latest = 1")
     .all() as Record<string, unknown>[];
 
   const scored = rows.map((row) => {
@@ -408,10 +410,22 @@ export function retrieveNotes(
     }
     score += note.strength * 0.5;
     score += Math.min(note.retrieval_count, 10) * 0.1;
+    // Recency sebagai pengaman: note lama yang sering ke-recall makin kuat
+    // (retrieval_count), jadi tanpa ini koreksi baru bisa kalah ranking
+    // dari nilai lama yang belum ke-supersede. Bonus kecil (maks 0.3,
+    // meluruh ~30 hari) — cukup buat mecah seri, ga ngalahin keyword match.
+    const ageDays = daysSince(note.created_at);
+    if (Number.isFinite(ageDays)) score += 0.3 * Math.max(0, 1 - ageDays / 30);
     return { note, score };
   });
 
-  let best = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
+  // Skor sama → yang lebih baru duluan (seq = urutan insert).
+  const byScoreThenNewest = (
+    a: { note: MemoryNote; score: number },
+    b: { note: MemoryNote; score: number },
+  ) => b.score - a.score || (b.note.seq ?? 0) - (a.note.seq ?? 0);
+
+  let best = scored.filter((s) => s.score > 0).sort(byScoreThenNewest).slice(0, limit);
 
   // 1-hop expansion: note yang ngelink ke hasil teratas ikut masuk.
   if (expand && best.length > 0) {
@@ -427,7 +441,7 @@ export function retrieveNotes(
         extra.push({ note: other, score: b.score * 0.5 * link.strength });
       }
     }
-    best = [...best, ...extra].sort((a, b) => b.score - a.score).slice(0, limit);
+    best = [...best, ...extra].sort(byScoreThenNewest).slice(0, limit);
   }
 
   // Catat akses (retrieval_count naik) — helps "grow".
diff --git a/tests/test-memory-remember-m73.mjs b/tests/test-memory-remember-m73.mjs
index 47e3d41..e0e8280 100644
--- a/tests/test-memory-remember-m73.mjs
+++ b/tests/test-memory-remember-m73.mjs
@@ -132,7 +132,10 @@ async function main() {
       const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
       const notes = g.notesDir(path.join(base, '.kian_data'));
       const r = await e.evolvePass(db, notes);
-      assert.ok(r.superseded >= 1, `konflik ga kedeteksi (superseded=${r.superseded})`);
+      // M109: supersede key sama sekarang langsung saat remember, jadi
+      // evolve ga perlu (dan ga akan) nge-supersede lagi — yang penting
+      // state akhirnya: note lama superseded, di bawah ini.
+      assert.ok(r.superseded >= 0, `evolve error (superseded=${r.superseded})`);
       const old = db
         .prepare("SELECT is_latest, superseded_by FROM memory_notes WHERE content = 'deploy pakai tag v1'")
         .get();
diff --git a/tests/test-memory-supersede-m109.mjs b/tests/test-memory-supersede-m109.mjs
new file mode 100644
index 0000000..dc4d873
--- /dev/null
+++ b/tests/test-memory-supersede-m109.mjs
@@ -0,0 +1,129 @@
+/**
+ * test-memory-supersede-m109.mjs — koreksi fakta harus langsung menang.
+ *
+ * Regresi dari tes live 2026-12-21: remember "ungu tua" lalu koreksi
+ * "hijau zamrud" dengan key sama, restart, agent tetap jawab nilai lama
+ * karena supersede baru terjadi di evolve pass (yang belum tentu jalan
+ * sebelum recall berikutnya), dan remember identik berulang mengantri
+ * evolve berkali-kali.
+ */
+import assert from 'node:assert/strict';
+import fs from 'node:fs';
+import os from 'node:os';
+import path from 'node:path';
+import { executeRemember } from '../src/core/execution/memory.ts';
+import { openMemoryDb, closeMemoryDb, retrieveNotes, queueSize } from '../src/core/memory-graph.ts';
+
+let pass = 0;
+let fail = 0;
+async function test(name, fn) {
+  try {
+    await fn();
+    pass++;
+    console.log(`ok   ${name}`);
+  } catch (e) {
+    fail++;
+    console.log(`FAIL ${name}: ${e.message}`);
+  }
+}
+
+function withHome(fn) {
+  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-mem-m109-'));
+  const prevHome = process.env.HOME;
+  process.env.HOME = base;
+  try {
+    return fn(base);
+  } finally {
+    closeMemoryDb();
+    if (prevHome === undefined) delete process.env.HOME;
+    else process.env.HOME = prevHome;
+    try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
+  }
+}
+
+async function main() {
+  await test('koreksi key sama: nilai lama langsung is_latest=0 TANPA evolve', async () => {
+    withHome((base) => {
+      executeRemember('favorite_color', 'warna favorit ungu tua', 'ctx', { saveDecision: () => {} });
+      executeRemember('favorite_color', 'warna favorit hijau zamrud', 'ctx', { saveDecision: () => {} });
+      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
+      const rows = db
+        .prepare("SELECT content, is_latest, superseded_by FROM memory_notes WHERE title = 'favorite_color'")
+        .all();
+      assert.equal(rows.length, 2, 'sejarah harus tetap dua note');
+      const latest = rows.filter((r) => Number(r.is_latest) === 1);
+      assert.equal(latest.length, 1, `harus tepat satu latest, dapat ${latest.length}`);
+      assert.match(String(latest[0].content), /hijau zamrud/, 'yang latest harus koreksi');
+      const old = rows.find((r) => /ungu tua/.test(String(r.content)));
+      assert.ok(old?.superseded_by, 'note lama harus punya superseded_by');
+    });
+  });
+
+  await test('recall setelah koreksi: hanya nilai baru yang muncul', async () => {
+    withHome((base) => {
+      executeRemember('favorite_color', 'warna favorit ungu tua', 'ctx', { saveDecision: () => {} });
+      executeRemember('favorite_color', 'warna favorit hijau zamrud', 'ctx', { saveDecision: () => {} });
+      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
+      const hits = retrieveNotes(db, 'warna favorit apa', { limit: 5, expand: false });
+      const contents = hits.map((h) => h.content).join(' | ');
+      assert.match(contents, /hijau zamrud/, 'recall harus nemu koreksi');
+      assert.doesNotMatch(contents, /ungu tua/, 'recall ga boleh bawa nilai lama');
+    });
+  });
+
+  await test('remember identik berulang: tidak mengantri evolve lagi', async () => {
+    withHome((base) => {
+      executeRemember('pet_name', 'kucing namanya Mochi', 'ctx', { saveDecision: () => {} });
+      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
+      const before = queueSize(db);
+      executeRemember('pet_name', 'kucing namanya Mochi', 'ctx', { saveDecision: () => {} });
+      executeRemember('pet_name', 'kucing namanya Mochi', 'ctx', { saveDecision: () => {} });
+      assert.equal(queueSize(db), before, 'remember identik ga boleh nambah antrian evolve');
+      const rows = db.prepare("SELECT id FROM memory_notes WHERE title = 'pet_name'").all();
+      assert.equal(rows.length, 1, 'remember identik ga boleh bikin note baru');
+    });
+  });
+
+  await test('koreksi beruntun: hanya nilai terakhir yang latest', async () => {
+    withHome((base) => {
+      executeRemember('kota', 'tinggal di Depok', 'ctx', { saveDecision: () => {} });
+      executeRemember('kota', 'tinggal di Bogor', 'ctx', { saveDecision: () => {} });
+      executeRemember('kota', 'tinggal di Jakarta', 'ctx', { saveDecision: () => {} });
+      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
+      const latest = db
+        .prepare("SELECT content FROM memory_notes WHERE title = 'kota' AND is_latest = 1")
+        .all();
+      assert.equal(latest.length, 1);
+      assert.match(String(latest[0].content), /Jakarta/);
+    });
+  });
+
+  await test('seq (rowid) beneran kebaca, bukan selalu 0', async () => {
+    withHome((base) => {
+      executeRemember('a_key', 'nilai a', 'ctx', { saveDecision: () => {} });
+      executeRemember('b_key', 'nilai b', 'ctx', { saveDecision: () => {} });
+      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
+      const hits = retrieveNotes(db, 'nilai', { limit: 5, expand: false });
+      assert.ok(hits.length >= 2);
+      assert.ok(hits.every((h) => (h.seq ?? 0) > 0), 'seq harus > 0 (SELECT rowid, *)');
+    });
+  });
+
+  await test('nilai lama di-remember lagi setelah koreksi: dia yang latest lagi', async () => {
+    withHome((base) => {
+      executeRemember('favorite_color', 'warna favorit ungu tua', 'ctx', { saveDecision: () => {} });
+      executeRemember('favorite_color', 'warna favorit hijau zamrud', 'ctx', { saveDecision: () => {} });
+      executeRemember('favorite_color', 'warna favorit ungu tua', 'ctx', { saveDecision: () => {} });
+      const db = openMemoryDb(path.join(base, '.kian_data', 'memory.db'));
+      const latest = db
+        .prepare("SELECT content FROM memory_notes WHERE title = 'favorite_color' AND is_latest = 1")
+        .all();
+      assert.equal(latest.length, 1);
+      assert.match(String(latest[0].content), /ungu tua/);
+    });
+  });
+
+  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
+  process.exit(fail > 0 ? 1 : 0);
+}
+main();
