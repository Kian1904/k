# K' — SPEC v0.2

> Dokumen ini adalah SUMBER KEBENARAN project. Semua AI (Claude/Gemini/Qwen/ChatGPT)
> WAJIB baca file ini sebelum kerja apapun. Chat/history tidak dianggap sumber
> kebenaran — kalau chat dan file ini beda, file ini yang menang.

## Tujuan
Membangun agentic AI CLI otonom (setara Claude Code / Codex / Gemini CLI /
Hermes Agent) yang jalan di Termux, ditenagai LLM API gratisan (multi-provider
cascade). Setelah stabil, dihubungkan ke aplikasi profitable via MCP plugin system.

## ERA v0.1 — WORKSTREAMS & FINISH LINE (2026-12-16)

Era milestone build-up (M18–M67) selesai: agent core, squad, approval,
budget, observability, memory retrieval, compaction — semua jalan dan
teruji (baseline 1719 pass / 104 file di Termux + cloud `kian-build`).
Sekarang masuk era **v0.1: produk pertama yang JADI**. Kerja tidak lagi
diorganisir sebagai milestone lepas, tapi sebagai 3 workstream (WS).
Milestone tetap ada (M68, M69, ...) sebagai satuan kerja + bukti test,
dan tiap milestone baru WAJIB nyebut workstream-nya.

### Finish line v0.1 — tag `v0.1.0` dirilis kalau 3 ini centang semua:
1. **Cross-platform**: `npm install && npm test` hijau di ≥2 OS non-Termux
   (Ubuntu + macOS atau Windows) via CI matrix.
2. **Memory evolve end-to-end**: task selesai → reflect pass → note .md
   + link bertipe → decay/strengthen jalan → retrieval pakai graph.
3. **TUI v2**: Trace/Spinner/DiffBlock/StatusBar + streaming, jalan di
   Termux tanpa flicker; `tui.js` ANSI-manual sudah dihapus.

### WS-1 — Memory "link-it, grow with u" (jantung produk)
- Konsep: gabungan A-MEM (Zettelkasten agentic, link + evolution) dan
  Supermemory (relasi bertipe updates/extends/derives, lifecycle per
  tipe memory, dreaming = evolution batch deferred).
- Evolve istilah resmi (pilihan user, bukan "dream"/"reflect").
- Arsitektur (FINAL): **Cloud evolve, local sync** — device kecil =
  sink + re-index saja (FTS5 lokal, murah), evolution engine (LLM call,
  link formation, decay) jalan di cloud machine `kian-build`. Alur:
  task selesai → note mentah ke cloud → evolve pass di cloud → hasil
  (.md + index) sync balik → device re-index lokal.
- Storage: `.md` per note (human-readable, Obsidian-style) + SQLite
  sebagai indeks (`notes`, `links(from,to,type,strength,created)`, FTS5).
- Path memory vault (FINAL): `~/storage/shared/hermes/kian-memory/` —
  subfolder vault Obsidian user (configurable). Note memory tampil di
  Obsidian, bisa dibaca/diedit/manual-linked oleh user; agent re-index
  dan menghormati edit manual.
- Secret-handling (FINAL): auto-redact sebelum note ke vault. Note yang
  berisi secret (key/credential/task-sensitive) disimpan ke data store
  lokal `~/.kian_data/`, TIDAK PERNAH ke shared vault.
- Relasi bertipe + `is_latest` flag (kontradiksi: yang baru menang untuk
  "true now", sejarah utuh). Tipe memory: fact / preference / episode
  (episode decay, preference strengthen).
- Evolution = LLM call batch saat idle (queue), bukan inline per note.
- Retrieval: FTS5 match → 1-hop link expansion → boost dari strength +
  retrieval_count.

**M73 hasil faktual (implementasi, 1794 pass / 0 fail):**
- `src/core/memory-graph.ts` — schema (memory_notes, memory_links, memory_queue),
  note .md + index, relasi bertipe, resolveUpdates (is_latest + superseded_by),
  decayEpisodes (episode → strength turun), retrieveNotes (keyword + 1-hop
  expansion + boost), reindexFromFiles (device yang cuma sync file).
- `src/core/memory-evolve.ts` — evolvePass (batch, analyzer LLM OPSIONAL:
  tanpa LLM tetap jalan via heuristics), conflict detection, rewrite file .md.
- `src/core/memory-reflect.ts` — autoReflect: task selesai → note EPISODE
  (jejak langkah), deterministik tanpa LLM call.
- `src/core/execution/memory.ts` — `remember` dual-write (decisions + graph).
- `/memory` command: status | list <q> | show <id> | evolve | sync.
- Evolve pass jalan OTOMATIS saat agent idle (repl.js), bukan manual doang.
- **4 BUG nyata ketemu & diperbaiki saat E2E test:**
  1. hash 32-bit COLLIDE → "…tag v1" dan "…tag v2" dapet ID sama → note
     kedua menimpa yang pertama (sejarah hilang). Fix: FNV-1a 64-bit + salt.
  2. note lama ditulis ulang dengan nilai baru → "superseded" ga berarti apa-apa.
     Fix: note lama ga ditimpa (sejarah utuh).
  3. conflict detection butuh overlap >= 2 → kasus nyata (1 keyword) ga
     terdeteksi. Fix: overlap >= 1 ATAU title sama.
  4. supersede TERBALIK (note lama nge-supersede note baru) → karena
     created_at sama-ms + cache basi. Fix: re-check is_latest dari DB per
     iterasi + tie-break seq (rowid) + proses dari yang terbaru.
**M74 — vault + redaksi + config privat (selesai):**
- `src/core/memory-paths.ts` — vault vs local resolver + deteksi secret
  (github/openai/hf/ibk/JWT/private-key/key=value/Bearer/URL-kredensial).
  Note yang mengandung secret TIDAK PERNAH masuk shared vault (tetap lokal
  di `~/.kian_data/memory/`) — bukan sensor sebagian, tapi "jangan bocorin".
  Env override `K_MEMORY_VAULT` (dipakai test + user yang mau vault lain).
- `config.yaml` (isi asli) DIHAPUS dari history git (filter-branch) + dari
  repo. Sekarang: `config.local.yaml` (user, gitignored, dibaca duluan) +
  `config.template.yaml` (repo, default, ke-commit). Default branch repo
  diubah ke `master` (ruleset non_fast_forward ngikut default branch).
- `.env` ga pernah ke-commit (verified: ga ada API key di history).

**M75 — analyzer LLM (opt-in):**
- `src/core/memory-analyzer.ts` — prompt + parse JSON ketat, validasi id (id
  karangan LLM DITOLAK), tipe relasi dinormalisasi, strength di-clamp.
- Evolve pass bisa pakai batch analyzer: 1 LLM call untuk SELURUH batch
  (bukan per note). Default = HEURISTICS (keyword overlap + deteksi konflik) →
  nol API call, nol biaya. LLM cuma jalan dengan `/memory evolve --smart`.
- Per-note analyzer jadi fallback untuk note yang batch analyzer ga tangani.
- Fix: dalam satu batch hanya note lebih baru yang boleh supersede yang lebih
  lama (cegah saling supersede).

**M76 — sync bundle (cloud evolve, local sync):**
- `src/core/memory-sync.ts` — export/import bundle JSON (file .md = sumber
  kebenaran yang portable; db = index yang rebuildable). Note LOKAL
  (ber-secret) TIDAK ikut bundle. Path traversal di-drop.
- `/memory export [file]` | `/memory import <file>` (import → reindex).
- Alur cloud evolve: device export → cloud (atau device lain) import →
  evolve di sana (heuristics atau `--smart`) → export lagi → device import.
- E2E terverifikasi di cloud machine: export 2 note → import device B →
  reindex 2 note → retrieval jalan.

- **SELESAI (M87)**: sync otomatis berkala — `/setup sync interval <menit>` → push+pull dua arah saat idle (lihat M87).

**M77 — audit CI (17 Des 2026):**
- Bukti: commit `f06df81` (SEBELUM fix) → run `49890241969` merah di Windows
  + macOS: `tests/test-memory-remember-m73.mjs` — assertion "regresi: evolve
  terdeteksi konflik key sama → updates + superseded: note lama harus
  superseded" (expected is_latest=0, got 1). AKAR: `detectConflicts` butuh
  keyword overlap ≥ 2, kasus nyata (1 keyword) ga pernah terdeteksi — bug
  logika (bukan Windows-specific). Fix di `43da016`: `shared >= 1 || title sama`.
- Commit `ed5687b` (SETELAH fix): Windows node 22/24/26 = success, log
  "1825 pass, 0 fail | 117 file" — nol file gagal. Run itu tetap "failure"
  overall karena 3 job macOS `cancelled` = "runner not acquired" (infra
  GitHub, bukan kode).
- Dedupe trigger: `concurrency: group: ci-${{ github.sha }}` +
  `cancel-in-progress: true`. Push ke main DAN master dari commit sama →
  group sama → run kedua membatalkan run pertama. 1 matrix per commit.
  Diverifikasi: commit `f703caa` → 2 run, 1 cancelled + 1 jalan.
- Fix smoke step (M77): `index.js` ga tanganin `--help` → boot REPL → di CI
  (stdin bukan TTY) REPL quit → `Boot failed: readline was closed` → exit 1.
  Sekarang `--help`/`--version` keluar langsung, tanpa REPL. 4 test baru.
  Catatan: `##[error]Process completed with exit code 1` di log BUKAN berarti
  job gagal — smoke step punya `continue-on-error: true`; cek
  `gh run view --json jobs` untuk conclusion sebenarnya.
- M78: `actions/checkout@v4` → `@v7`, `actions/setup-node@v4` → `@v7` (v4
  masih target Node 20 yang deprecated). Commit `ea5c0b4`.

**M79 — hybrid sync (local default, cloud opt-in) — WS-1 TUNTAS:**
- Konsep "cloud" = DI MANA SAJA yang bukan device utama (box/server/laptop);
  LLM tetap remote API — cloud cuma mesin eksekusi, bukan otak.
- `src/core/memory-sync-config.ts` — config `sync:` di `config.local.yaml`:
  `mode: local|cloud` (DEFAULT LOCAL), `remote`, `transport: git|http`,
  `branch: memory-sync`, `auto: bool`. Validasi: cloud tanpa remote → error
  jelas + fallback aman ke local.
- `src/core/onboarding.ts` — setup pertama (config.local.yaml belum ada):
  tanya "Connect to cloud or your server to sync evolve?" → default LOCAL.
  Non-TTY (CI/pipe) = skip total, ga pernah block boot. Timeout 30s → default.
- `src/commands/setup.ts` — `/setup` (status | sync local | sync cloud <url>
  [git|http] | sync auto on|off | wizard).
- `src/core/memory-sync-exec.ts` — push/pull bundle: transport **git**
  (commit ke branch `memory-sync` di remote, push idempoten: bandingkan
  KONTEN note bukan metadata yang berubah tiap export) dan **http**
  (POST/GET `/memory-sync`). Pull → import + reindex dari file .md.
- Auto mode: setiap task selesai → evolve pass (selalu di local) + push
  bundle ke remote (kalau mode cloud + auto).
- E2E tanpa jaringan: push ke bare repo lokal → clone → pull di "device
  kedua" (HOME + K_MEMORY_VAULT beda) → note utuh (frontmatter di-enrich,
  body + id terbawa).
- Pitfall yang ketahuan saat test: (1) `withHome` test helper yang return
  `fn(base)` tanpa await bikin `finally` restore env SEBELUM body async
  selesai → test nulis ke vault ASLI. (2) Idempotensi harus bandingkan konten
  note, bukan bundle JSON mentah (created_at berubah tiap export).
- 7 test baru (`tests/test-sync-hybrid-m79.mjs`). Suite: 1839/0, 119 file.
  Commit `0a0de7f`.
- **Sisa WS-1: TIDAK ADA.** Sync otomatis = selesai (auto mode + push).

**M80 — status bar real-time + perbaikan cascade (17 Des):**
- M80a/b: `/model` persistent + `.settings.json` hilang → seed provider dari
  `.env`. `ensureEnvProviders`: provider yang punya `*_API_KEY` di .env ikut
  terdaftar (openrouter/mistral), bukan di-skip.
- M80c: WarpBar render `provider || model` → `/model` push `model`+`provider`
  bareng (sebelumnya prompt keliatan stuck).
- M80d: `printAssistantMessage`/`printUserMessage`/`header` wrote `console.log`
  mentah → ketimpa frame Ink → **reply "hilang"**. Fix: lewat `uiSink`.
- M80e: **circuit breaker fail-open** — semua provider cooldown → primary
  tetap dicoba (sebelumnya: cascade mati total → "Semua provider gagal" →
  reply kosong). Akar: `classifyIntent` kena 429 → groq cooldown →
  `runCasual` skip semua.
- M80f: provider .env extra dapat `DEFAULT_BASE_URLS` (openrouter/mistral) —
  sebelumnya baseUrl kosong → `fetch('')` → "Invalid URL" → cascade mati.
- M80g: **BLACKLIST model permanen** (`src/core/model-blacklist.ts`): default
  prefix `nvidia/`; provider yang modelnya terlarang → DIMATIKAN, atau diganti
  `blacklist.fallback.<provider>`. Jalur TERAKHIR (setelah semua override
  model). Config: `blacklist.models` + `blacklist.fallback` di
  config.local.yaml.
- Label bar: primary selalu tampil; kalau provider aktif ≠ primary →
  `primary (via aktif)`.

**Provider state akhir (17 Des):**
- nvidia → `poolside/laguna-xs-2.1` (primary) · groq → `qwen/qwen3.8-27b` ·
  openrouter → `z-ai/glm-5.3:free` (ctx 1M, tools terverifikasi).
- Cascade: `nvidia → groq → openrouter`. Mistral DIHAPUS. Key OpenRouter lama
  (401 "User not found") diganti.
- Model free OpenRouter yang terverifikasi jalan: `z-ai/glm-5.3:free` (text
  ✅ tools ✅), `scaledown/toolcall:free` (tools ✅), `liquid/lfm-3-1.7b:free`,
  `openrouter/free`, `~z-ai/glm-latest:free`, `~recursive/flint-latest:free`,
  `recursive/flint-v1.1:free`. Gagal/limit: `google/gemma-4-31b-it:free` (429),
  `scaledown/toolcall-fast:free` (wajib tools array). Semua `nvidia/*`
  diblokir.
- Model NVIDIA (NIM) yang terverifikasi available: `qwen/qwen4-35b-a3b`,
  `thinkingmachines/inkling-2-mini`, `minimaxai/minimax-m3.1-flash`,
  `stepfun-ai/step-5-preview`. `z-ai/glm-5.3-flash` terdaftar tapi timeout
  2×110 detik (praktis ga bisa dipakai via NIM free tier).
- Auto-forget: episode expired di-purge saat evolve pass; noise filter.

**M80h–M80l — fix TUI + model picker (18 Des, lanjutan):**
- M80h: **streaming reply lewat streamSink** — `run-casual.js` nulis
  `process.stdout.write` mentah (ketimpa frame Ink) → reply ga keliatan.
  `setStreamSink` di ui.js → `shell.api.streamChunk` → state.streaming.
  `repl.js` juga: `KIANNNNN: response` lewat printAssistantReply.
- M80i: **/model pick** — picker interaktif di DALAM TUI yang sama
  (`state.picker` di Shell, bukan Ink instance kedua → ga rebut stdin).
  Katalog lengkap per provider: `src/core/model-catalog.ts` (live
  OpenRouter/NVIDIA/Groq + config), model blacklist ga ikut tampil.
  Navigasi ↑↓/PgUp/PgDn/Tab, filter ketik, Enter pilih, Esc batal.
  Pilih → simpan `models.<provider>` + primary, tutup, balik layar utama.
  `src/core/active-shell.ts` (shell global), `picker-handler.ts`.
- M80i+: **parity Qwen Code** — adaptasi `BaseSelectionList` +
  `DescriptiveRadioButtonSelect` (Apache-2.0, credit di LICENSE/NOTICE):
  list radio bernomor, cursor `›`, window scroll, numeric quick-select
  (ketik "3" → item ke-3), detail panel Modality / Context Window /
  Base URL / API Key, `MODEL_DIALOG_FIXED_ROWS` + compact dialog
  (tinggi terminal dari `stdout.rows`, fallback aman 24 baris, min 4 item).
- M80j: `getModelPrimary()` fallback ke `routing.primary` (sebelumnya null
  sebelum LLM call pertama → header tanpa model id, picker ga nandain
  "← dipakai"). Primary konsisten dengan `cascade[0]`.
- M80k: **Enter ga works di Termux** — Ink `parse-keypress` cuma kenali
  `\r` sebagai 'return'; on-screen keyboard kirim `\n` (jadi 'enter') /
  `\r\n` (jadi string kosong). Fix: `src/core/stdin-normalize.ts`
  (normalizer newline → CR, warisi isTTY/setRawMode, flush CR 30ms) +
  `isEnterKey()` di Shell.
- M80l: label `/model` include model id (`GROQ (groq) · qwen/qwen3.8-27b`);
  `state.provider` = provider key (bukan label).
- Test baru: test-model-picker-m80i, test-model-picker-qwen-parity,
  test-stdin-newline-m80k, test-no-cjk-in-source. Suite 1880/0, 127 file.
  Commit `86e977f`, `8cdce7c`, `731aa96`, `cf53244`.
- M80m: banner versi baca `package.json` (sebelumnya hardcode `'0.2.0'`
  di `src/repl.js` → layar user selalu "KIANNNNN v0.2.0" walau package 0.3.0).
  Test: `tests/test-banner-version-m80m.mjs`.
- M80n: **packaging tsx** — `tsx` dipindah dari `devDependencies` →
  `dependencies` (bin/kian butuh `tsx/esm/api`; install produksi
  `--omit=dev` sebelumnya mati ERR_MODULE_NOT_FOUND). Verifikasi nyata:
  `npm pack` → install tarball ke dir kosong `--omit=dev` → `kian --version`
  → `k v0.3.0` + `--help` jalan. README install tanpa `--include=dev`.
  `*.tgz` masuk .gitignore. Test: `tests/test-packaging-tsx-m80n.mjs`.

**M81 — context compaction v2 (distill) + fix konteks pesan lama:**
- `src/distill.js` (28 baris) punya 4 masalah:
  1. digest baca `r.task` — kolomnya `content` → **"task: undefined"** semua baris.
  2. digest ga dipotong → 100 baris konten besar = prompt raksasa (token bocor).
  3. cuma 1 ronde: conversations 500 → cuma 100 dihapus, masih > threshold.
  4. ringkasan kosong → baris tetap dihapus (data hilang).
- Fix: `buildDigest()` pakai `content`+`role`+`action`+`reasoning` (dipotong
  per baris 200 char, total 12000 char); loop ronde (max 5, batch 100) sampai
  di bawah threshold; ringkasan kosong/gagal → baris TIDAK dihapus.
- **Bug konteks:** `getConversation(threadId, limit)` ambil N pesan PERTAMA
  (ORDER BY id ASC LIMIT) — dipakai buat context casual chat → yang kepakai
  justru pesan LAMA. Tambah `getRecentConversation(threadId, limit)` (N
  pesan TERAKHIR, kronologis). Dipakai di: casual history (repl +
  telegram-bot), `/history`, `/status`, ctx% indicator.
- `run-casual.js`: `buildCasualHistoryText()` — tiap pesan dipotong
  (600 char), total dibatasi (4000 char), ambil dari yang TERBARU.
- Test: `tests/test-context-compaction-m81.mjs` (11). Suite 1898/0, 130 file.

**M82 — memory agent tegas (learning + memory graph nyambung) + python/node di agent:**
- **Memory prompt:** sebelumnya yang masuk prompt cuma `decisions` dari
  `retrieveRelevant` — `learning` yang ikut diambil dibuang, dan note memory
  graph M73 (hasil remember/evolve) cuma kebaca lewat `/memory`. Agent ga
  pernah liat. Modul baru `src/core/task-memory.ts` → `loadTaskMemory()`
  gabungin decisions + learning + note graph (`retrieveNotes`, 1 baris per
  note, max 240 char, dedupe) jadi array `{key, value}` yang sama dengan yang
  dibaca `plan.ts`. `run-task.ts` manggil ini; fallback `getRecentDecisions`
  kalau kosong/gagal (graph db ga ada juga aman).
- **Tools:** `KNOWN_ACTIONS` (`src/agents.js`) nambah `python` + `node` (18
  aksi). M71 udah nambah action-nya ke parser/prompt/executor tapi daftar
  agent belum ikut → `validateAgent` nolak & `coder` ga boleh pakai python.
  `coder.actions` + persona ikut ditambah (arahin pakai python buat hitung).
- Test: `tests/test-memory-tools-m82.mjs` (14) + 2 check baru di
  `test-agents.mjs`. Suite 1914 pass / 0 fail, 131 file. `tsc --noEmit` bersih.

**M83 — dynamic tool registry (WS-4 T2): daftar action dari registry, bukan hardcode:**
- Sebelumnya daftar action hardcode di tiga tempat: `ACTION_FORMAT` (system.js),
  `KNOWN_ACTIONS` (agents.js), regex parser (plan.ts) → bisa beda sendiri
  (M71 lupa KNOWN_ACTIONS → python ditolak agent).
- `src/core/tool-registry.ts` (BARU): `ToolDef {name, summary, format, group}`;
  19 tool (18 action + done), format prompt lama dipindah apa adanya.
  API: `listTools`, `toolNames`, `getTool`, `registerTool`, `unregisterTool`,
  `actionPattern`, `buildActionFormat`. `registerTool()` → ikut ke prompt.
- `src/prompts/system.js`: `ACTION_FORMAT = buildActionFormat()` (string hasil
  persis sama, 3883 char).
- `src/agents.js`: `KNOWN_ACTIONS = toolNames()` minus done; `validateAgent`
  validasi live ke `toolNames()`.
- `src/plan.ts`: regex ACTION dari `actionPattern()`.
- `/tools [filter]` command (`src/commands/tools.ts`) + masuk `/help`.
- **BUG ketemu:** regex parse `CODE:` belum nerima `CODE: |` (padahal itu persis
  format di ACTION_FORMAT) → ACTION python/node gagal parse. Fix: `\|?`.
- Test: `tests/test-tool-registry-m83.mjs` (22). `test-code-action-m71` diubah
  ke behavioral (parse planStep). Suite 1936 pass / 0 fail, 132 file.

**M84 — paralel wave di REPL: approval diserialkan (WS-4 sisa):**
- M28 udah bikin executePlan paralel (Promise.allSettled per wave) + approval
  queue buat Telegram, tapi REPL masih manggil createApprovalController
  langsung → dua worker satu wave bisa minta approval barengan & rebutan
  resolver ask() (readline / queue input Ink).
- Fix: `src/repl.js` bungkus approvalController pakai `createApprovalQueue()`
  (FIFO). `askApproval` yang dipakai runInstruction + executePlan = hasil queue.
- Test: `tests/test-repl-approval-queue-m84.mjs` (7) — tanpa queue ask overlap,
  dengan queue maxActive===1 + FIFO, jawaban tolak diterusin, wiring repl.js.
  Suite 1943 pass / 0 fail, 133 file.

**M85 — task besar: rencana > MAX_PLAN_TASKS auto-batch (bukan ditolak):**
- Dulu `validatePlan` nolak kalau tasks > `MAX_PLAN_TASKS` (4) → plan ok:false →
  fallback single agent. Sekarang `MAX_PLAN_TOTAL_TASKS = 12` (3 × 4): rencana
  5–12 task diterima, dieksekusi per batch lewat `splitPlanIntoBatches()`
  (urutan wave topological dipertahankan; wave >4 dipecah per potongan).
- `executePlan`: loop batch → wave → Promise.allSettled. Perilaku ≤4 task sama
  persis (event `batch_start` cuma muncul kalau batch >1).
- Prompt orchestrator: "utamakan maks 4 task, boleh sampai 12 — sistem pecah
  otomatis jadi batch".
- Test: `tests/test-large-task-batch-m85.mjs` (12) + `test-orchestrator-plan`
  diupdate (5 task valid, 13 ditolak). Suite 1956 pass / 0 fail, 134 file.

**M86 — MCP-first (WS-4 T3): MCP tools jadi first-class di prompt + pool refresh:**
- Sebelumnya daftar MCP tool di prompt di-map mentah tanpa batas (jumlah tool,
  panjang deskripsi, total karakter) dan tidak ada instruksi untuk pakai MCP —
  model cenderung mengerjakan ulang fungsinya pakai bash/web.
- `src/core/mcp-tools.ts` (BARU): `formatMcpToolsForPrompt` — cap default
  24 tool / 180 char deskripsi / 12 param / 6000 char total; sisanya diringkas
  "… dan N tool lain". `MCP_FIRST_RULE`: kalau ada MCP tool yang cocok dengan
  kebutuhan → WAJIB `ACTION: mcp_call`, bukan bash/web_fetch; built-in cuma
  kalau tidak ada yang cocok.
- `src/plan.ts`: pakai formatter + aturan MCP-FIRST di user prompt (cuma kalau
  ada tool MCP).
- `src/run-task.ts`: `mcp_call` ke tool yang tidak ada di pool → refresh pool
  SEKALI lewat `refreshMcpPoolOnce` (`discoverTools` + `filterToolsForAgent`,
  hormati `agentConfig.mcpTools`) lalu coba lagi; kalau masih gagal, pesan error
  menyebut nama tool yang tersedia. Refresh → pool baru ikut prompt langkah
  berikutnya.
- `/tools` sekarang juga nampilin MCP pool; `/tools mcp` = daftar MCP saja.
- Test: `tests/test-mcp-first-m86.mjs` (27). Suite 1983 pass / 0 fail, 135 file.

**M87 — auto-sync memory berkala (WS-1 sisa M76):**
- Sebelumnya sync cloud cuma manual (`/memory push|pull|syncall`) atau push
  sekali setelah task selesai (kalau `sync.auto`). Hasil evolve dari cloud /
  device lain baru ketarik kalau user inget `/memory pull`.
- `src/core/memory-auto-sync.ts` (BARU): `createMemoryAutoSync({readConfig,
  sync, isBusy, now, tickMs}) → {tick, start, stop, status}`. `tick()`:
  mode harus cloud + `sync.intervalMin > 0`, lewat kalau ada task jalan
  (`isBusy`), lewat kalau sync lain in-flight, lewat kalau belum jatuh tempo;
  kalau jalan → push + pull dua arah (git atau http). Error → hasil `ok:false`,
  tidak pernah throw. `start()` = setInterval 30 dtk + `unref()`.
- Config: `sync.intervalMin` (default 0 = mati, di-clamp >= 0).
  `/setup sync interval <menit>`; `/setup` status nampilin baris interval.
- `src/repl.js`: scheduler di-start sebelum loop utama; `taskBusy` + `withBusy`
  membungkus runInstruction / executePlan → tick nunggu task selesai.
- Test: `tests/test-memory-auto-sync-m87.mjs` (25). Suite 2008 pass / 0 fail, 136 file.

**M88 — capability suite E2E (agent, bukan cuma unit test):**
- `tests/test-capability-m88.mjs` — 7 skenario lewat `runTask` asli + mock
  provider (pola M58 benchmark), menguji kapabilitas M71–M87 end-to-end:
  1. `python` action E2E — agent nulis kode di langkah → stdout 42 (skip kalau
     python ga ada di environment, mis. Windows CI).
  2. `node` action E2E — sama, selalu jalan.
  3. memory masuk prompt (M82) — decision + learning (relevance TF-IDF) kebaca
     di prompt LLM yang diterima mock server (request body diperiksa).
  4. MCP-first prompt (M86) — daftar MCP tools + PARAMS + ATURAN MCP-FIRST.
  5. mcp_call tool asing (M86) — error nyebut 'tidak ditemukan di pool' +
     hint nama tool MCP yang tersedia.
  6. self-correct retry (M56) — balasan ngawur → retry → write+read → done.
  7. getRecentConversation (M81) — 2 pesan TERAKHIR vs getConversation 2
     pesan PERTAMA.
- Temuan saat nulis: hint nama tool MCP cuma masuk history (`pushHistory`),
  `print('mcp_err')` cuma cetak `err.message` → user ga lihat hint. Fix: cetak
  hint-nya juga.
- Test: 16 pass. Suite 2024 pass / 0 fail, 137 file.

**M89 — MCP catalog: connector Instabox (WS-4 T3 lanjutan):**
- `mcp/catalog/instabox.js` (BARU): entry `instabox` — `url`
  `https://api.instabox.sh/mcp` (publik, bukan rahasia), `envKeyVar:
  MCP_INSTABOX_API_KEY`, `envUrlVar: MCP_INSTABOX_URL` (override), `requiresKey: true`.
- `mcp/catalog/index.js`: `requiresKey` → entry tidak ditawarkan kalau key belum
  ada (prinsip lama: jangan tawarin connector mati). `resolveCatalog({})` tetap
  0 entry — kontrak test lama aman.
- KIAN `.env`: `MCP_INSTABOX_API_KEY` (key akun Kian1904 / kian-build).
- Live check: `initialize` + `tools/list` → 12 tool (create_machine, exec,
  read_file, write_file, list_machines, suspend_machine, …); `discoverTools()`
  KIAN → 12 tool. `/connect catalog` → `instabox`; `/connect catalog add
  instabox` → connection tersimpan bawa apiKey dari env.
- Test: `tests/test-mcp-catalog-m89.mjs` (17). Suite 2041 pass / 0 fail, 138 file.

**M90 — test SEMUA built-in tool agent (E2E, 18 action + done):**
- `tests/test-all-builtin-tools-m90.mjs` — tiap action di tool registry
  dijalankan lewat `runTask` asli + mock provider; yang dicek = EFEK NYATA,
  bukan cuma "reply-nya keparse": `write`, `read`, `list_dir`, `edit`, `append`,
  `mkdir`, `delete`, `rename`, `move`, `bash`, `python`, `node`, `remember`
  (cek db decision), `chat`, `delegate` (CLI `qwen` palsu di PATH; skip di
  win32), `web_search` (fetch stub serper), `web_fetch` (fetch + dns stub
  example.test), `mcp_call` (mock MCP server lokal: discovery + echo), `done`
  (setelah ada bukti write+read — done tanpa bukti ditolak contract gate).
- 22 pass, 0 fail, 0 skip (Termux; python ada). Suite 2063 pass / 0 fail, 139 file.

**M91 — 4 core tools baru: `glob`, `grep`, `todo`, `ask_user` (22 action + done):**
- `glob` — cari file berdasar pola nama (`src/core/execution/glob.ts`, globToRegExp
  sendiri: `*`, `**`, `?`, `{a,b}`; skip node_modules/.git; isSafePath; limit 200).
- `grep` — cari teks/regex di file (`src/core/execution/grep.ts`; fallback literal
  kalau regex invalid; `INCLUDE` filter; skip binary / >1 MB; limit 80).
- `todo` — checklist langkah kerja (`src/core/todo-list.ts`; `[x]` = selesai;
  state per-task di runTask; ikut masuk history).
- `ask_user` — tanya user di tengah task: `runTask(..., askUser?)` (arg ke-11) ←
  `runInstruction(..., askUser?)` (arg ke-10) ← REPL pakai `ask()`; tanpa
  callback → lanjut dengan asumsi.
- Registry 23 tool (22 action + done); `KNOWN_ACTIONS` 22; hint retry
  `planStepWithRetry` sekarang dari `toolNames()` (bukan list hardcode).
- Agents: researcher/coder/reviewer dapat glob/grep/todo/ask_user.
- `buildHistoryText` + `summarizeEntry` (context-compaction) nampilin 4 action baru.
- Test: `tests/test-core-tools-m91.mjs` — 46 pass, 0 fail. Suite 2110 pass / 0 fail, 140 file.
- **Fix Windows CI (M91):** `mcp/registry.js` + `src/experimental/artifact-registry.js`
  pakai `process.env.HOME || os.homedir()` — di Windows `os.homedir()` baca
  USERPROFILE, jadi isolasi HOME test (m89/mcp-client/m90) gagal (5 fail di
  windows-latest, 3 node).

**M92 — plugin tool loader (DSH-style) + preset mode tool:**
- `src/core/plugins.ts` — loader `~/.kian_data/plugins/*.mjs` (export default
  `{name, summary, format, run(ctx), needsApproval?}`) → `registerTool` otomatis;
  validasi nama/bentrok tool bawaan/format/run; error tercatat di listPlugins;
  state `~/.kian_data/plugins.json` `{disabled:[], mode}`;
  `loadPlugins`, `ensurePluginsLoaded`, `setPluginEnabled`, `setToolModePersisted`,
  `listPlugins`, `getPlugin`, `parsePluginArgs`.
- Executor generik di `run-task.ts`: action plugin → `run({args, step, cwd, workspaceRoot})`
  → string atau `{ok, output, error}`; `needsApproval` lewat askApproval; history entry
  `plugin:true` (buildHistoryText + summarizeEntry nampilin).
- Parser generik (`parsePluginArgs`): semua field `KEY: VALUE` (+ blok `KEY: |` dedent);
  REASONING/ACTION ga masuk args.
- Prompt dinamis: `getSystemPrompt()` / `getActionFormat()` (prompts/system.js) cache per
  `registryVersion` — register/unregister/ganti mode bump version; SEARCH_RULES cuma ikut
  kalau web_search aktif.
- Preset mode: `minimal` (11 core) | `standard` (23 bawaan, tanpa plugin) | `full` (semua + plugin).
- Command: `/plugin list | reload | enable <n> | disable <n> | mode [m] | path`
  (`src/commands/plugin.ts`), didispatch di repl; `/plugin` masuk /help. Plugin di-load
  di repl startup + tiap `planStep` (ensure idempotent).
- Test: `tests/test-plugins-m92.mjs` — 34 pass, 0 fail. Suite 2144 pass / 0 fail, 141 file.

**M93 — `kian web` (WS-2): web UI di browser (gantiin TUI Ink yang bermasalah):**
- `kian web [--port N]` (env `KIAN_WEB_PORT`, default 3080, bind 127.0.0.1 — server
  jalan di Termux, jadi akses file penuh; browser cuma tampilan via HTTP).
- `src/web/server.ts` — node:http, tanpa dependency baru: `GET /` (ui.html),
  `GET /api/state`, `POST /api/chat` (SSE), `POST /api/approve`, `POST /api/answer`,
  `POST /api/mode`.
- `src/web/session.ts` — `WebSession`: pipeline SAMA dengan REPL (classifyIntent →
  runCasual | runInstruction); approval & ask_user lewat SSE + POST jawaban
  (timeout: approval 10 mnt → deny, answer 15 mnt → ''); command /clear, /mode, /help.
- `src/web/ui.html` — dark, mobile-friendly: chat bubbles, trace step
  (reasoning/action/pre), kartu approval (Allow once/session/deny/condition),
  kartu ask_user (options), todo, status bar (model/mode/agent/cwd), auto-scroll.
- `src/ui.js` — `setEventSink(fn)`: hook mentah (print→(type,text), printBlock→
  ('block',text), actionIndicator→('action', ...)); web pasang sink selama SSE.
- `index.js` — subcommand `kian web` + `--help`; typo CJK di komentar dibersihkan.
- Test: `tests/test-web-m93.mjs` — 18 pass, 0 fail. Suite 2162 pass / 0 fail, 142 file.


**M98 — TUI restructure: picker dipecah ke `picker-shared.tsx` + `PickerPanel.tsx`:**
- `src/renderer/picker-shared.tsx` (BARU) — `DetailRow`, `DetailPanel`,
  `formatContextWindow`, `DialogPickerItem`: satu sumber buat dua mode picker
  (standalone `ModelPicker.tsx` dan inline `DialogManager.tsx`).
- `src/renderer/PickerPanel.tsx` (BARU) — presentasi model picker yang dipakai
  `Shell.tsx` (filter, radio list bernomor, detail panel, height-aware
  `MAX_MODEL_ITEMS_TO_SHOW=10` / `MODEL_DIALOG_FIXED_ROWS=14`, empty-state).
- `DialogManager.tsx` + `ModelPicker.tsx` — duplikasi detail panel dihapus,
  dua-duanya import dari `picker-shared.tsx`.
- `Shell.tsx` — render `PickerPanel`, bukan isi `DialogManager` langsung.
- Test: `test-model-picker-m80i.mjs` 9 pass, `test-model-picker-qwen-parity.mjs`
  10 pass, `test-renderer-m68.mjs` 9 pass. Suite 2194 pass / 0 fail, 144 file.
- `tsc --noEmit` → 0 error.

**M99 — memory: casual dapet konteks, `/task` journal viewer, reflect saat gagal:**
- **Casual pakai memory** (`src/run-casual.js`): `loadTaskMemory(instruction, {limit: 2,
  noteLimit: 2})` disuntik ke system prompt sebagai blok `Memory relevan`. Sebelumnya
  memory cuma masuk jalur task — chat biasa buta konteks project. Limit 2 biar
  prompt casual ga bengkak; gagal load = diabaikan (best-effort).
- **`/task` command** (`src/commands/task.ts`, BARU): `list` (id, goal, status,
  hitungan aksi, verified✗, tanda `● aktif` buat yang belum terminal) dan
  `show <id>` (goal, timeline, aksi ✓/✗ + error, acceptance criteria, catatan).
  Baca journal asli lewat `listTaskFiles`/`readJournal`/`replayJournal`/
  `taskSummaryFromJournal` — bukan bikin store baru. Didaftarkan di dispatch
  `repl.js` + entri `/help`.
- **Reflect di jalur gagal** (`src/run-task.ts`): `autoReflect` sekarang juga
  dipanggil saat recovery engine `stop` dan saat `loop limit` tercapai, bukan
  cuma saat `done`. Task gagal tetap ninggalin episode + learning di memory
  graph; tetap best-effort (ga pernah ngegagalkan task).
- Test: `tests/test-memory-task-m99.mjs` — **29 pass, 0 fail** (casual wiring,
  3 jalur reflect, `/task` fungsional pakai journal asli + HOME override,
  ringkasan/replay journal). Suite **2223 pass / 0 fail, 145 file**;
  `tsc --noEmit` → 0 error.

**M100 — closing: README diselaraskan + release v0.4.0:**
- **README ditulis ulang** biar cocok sama kode yang ada, bukan aspirasi lama:
  banner v0.4.0, 23 tool (dengan daftar lengkap per grup), `kian web`,
  tabel perintah lengkap (`/task`, `/plugin`, `/tools`, `/connect`, `/auth`,
  `/route`, `/plan`, `/squad`, `/history`…), bagian **Plugin** + bagian
  **Tools**, jumlah suite 145 file.
- **Contoh plugin di README diverifikasi beneran jalan**: ditulis ke
  `~/.kian_data/plugins/halo.mjs`, `loadPlugins()` → `loaded: ['halo']`,
  registry 23 → 24, `run()` balikin `Halo Kian` / `Halo dunia` (no-arg).
  Contoh yang salah (`description`, `run({args})`) dibenerin ke kontrak asli
  (`summary`, `format`, `ctx.args.TARGET`, `needsApproval`).
- **Versi 0.3.0 → 0.4.0** di `package.json` + `package-lock.json`; banner dan
  `kian --version` ikut otomatis (dibaca dari package.json, bukan hardcode).
- **CI diverifikasi**: run `main` M99 (`50648527165`) **success** 3m17s —
  Ubuntu + macOS + Windows × Node 22/24/26 semua hijau, termasuk fix M97.
  Run `master` `cancelled` = dedupe matrix (1 run per commit), bukan gagal.
- **Verifikasi akhir**: suite **2223 pass / 0 fail / 145 file**,
  `tsc --noEmit` → 0 error. Tag `v0.4.0`.

**M101 — fix loop "apa kabar?" + guard suite `.settings.json`:**
- **Bug intent** (`src/intent.js`): `REALTIME_MARKERS` punya `/\b(berita|news|kabar)\b/i`
  → "apa kabar?" kena kata "kabar" → heuristik `task` (confident) padahal
  `CASUAL_PATTERNS` punya pola "apa kabar" yang dicek belakangan. Fix: "kabar"
  sendirian tidak lagi realtime (harus "kabar terbaru/hari ini/…") + cek
  sapaan `apa kabar|gimana kabar|bagaimana kabar` paling awal (≤30 char).
- **Guard anti-loop** (`src/run-task.ts`): task yang dijawab `ACTION: chat`
  beruntun tanpa satu pun aksi teknis → berhenti di chat ke-2 dan balikin
  reply-nya, bukan `chat → done ditolak kontrak → chat → …` sampai maxLoops 25.
- **run-suite.sh**: backup + trap restore `.settings.json` — test yang nulis
  mock provider dan suite yang di-kill di tengah bikin `.settings.json` user
  nyangkut mock (provider asli ilang).
- Test: `tests/test-intent-chatloop-m101.mjs` — **13 pass, 0 fail**. Suite
  **2236 pass / 0 fail / 146 file**; `tsc --noEmit` → 0 error.

**M102 — provider kenari.id + override model provider .env:**
- **kenari.id** masuk lewat `.env` saja: `KENARI_API_KEY` + `KENARI_BASE_URL=https://kenari.id/v1`
  → `ensureEnvProviders()` otomatis mendaftarkan provider `kenari` (tanpa ubah registry).
- **Bug fix** (`src/providers-registry.ts`): `applyConfigModelOverrides()` dipanggil
  lagi setelah `ensureEnvProviders()` (3 jalur) — provider yang ditambah dari .env
  sebelumnya cuma dapat env `*_MODEL`, jadi `models.kenari` di `config.local.yaml` diabaikan.
- **Routing** (`config.local.yaml`): `primary: kenari`, cascade `kenari → groq → openrouter`
  (nvidia dibuang dari cascade), `models.kenari: solar-mini-4-5:free` (free, ctx 524,288 — paling gede di antara free non-nvidia).
- **Probe 68 model chat kenari** (nemotron/nvidia di-skip): 65 OK, 3 gagal
  (`gemini-4-carbon` 503 upstream, `glm-4-7-flash:free` timeout 45s, `mistral-5-nano` 400).
  Format ACTION valid pakai system prompt KIAN asli: deepseek-v4-1-flash-1214-fast 1.5s,
  abliterated 1.5s, qwen4-35b-a3b-uncensored 1.7s, minimax-m3 2.1s, laguna-xs-2-1:free 2.4s,
  solar-mini-4-5:free 2.7s, gpt-6-luna 3.0s. `gpt-oss-120b` di kenari timeout >120s.
- Test: `tests/test-env-providers-m80f.mjs` 4 pass. Suite 2236 pass / 0 fail / 146 file; tsc 0.

**M103 — approval/ask_user di TUI bisa dijawab (input dibuka saat nunggu jawaban):**
- **Bug**: `Shell.tsx` `useInput` punya `if (state.busy) return;` — selama task
  jalan `busy=true`, jadi menu approval (`1) Allow once …`) dan `ask_user`
  tampil tapi **input terkunci** → ga bisa dijawab sama sekali.
- **Fix**: `ShellState.awaitingInput` + `ShellApi.setAwaitingInput(on)`; guard
  jadi `if (state.busy && !state.awaitingInput) return;`; `repl.js` `ask()`
  manggil `setAwaitingInput(true)` saat nunggu jawaban dan `false` begitu
  dijawab; `InputPrompt` nampilin input box (bukan spinner) saat `awaitingInput`.
- Test: `tests/test-tui-approval-m103.mjs` — **11 pass, 0 fail**.

**M104 — casual punya identitas KIAN + waktu + command; chat repeat ga dobel:**
- **Bug "aneh"**: prompt casual generik ("Kamu asisten AI yang helpful…") tanpa
  identitas → model kenari `solar-mini-4-5:free` kenalan pakai nama modelnya
  sendiri ("Aku Solar Mini4.5") dan bilang ga punya daftar command/tool.
- **Fix** (`src/run-casual.js`): `CASUAL_SYSTEM` sekarang bilang "Kamu KIAN —
  agent CLI buatan Kian… (jangan sebut nama model)", inject waktu sekarang
  (`toLocaleString('id-ID')`) biar bisa jawab jam/tanggal tanpa masuk task,
  dan daftar command CLI (`/help /model /memory /task /tools /plugin …`).
- **Fix dobel print** (`src/run-task.ts`): chat ke-2 tanpa aksi teknis (guard
  M101) sekarang tidak di-print ulang — sebelumnya reply sama muncul 2x.
- Test: `tests/test-casual-identity-m104.mjs` — **6 pass, 0 fail**.

**M105 — reply casual dobel (streaming + printAssistantReply) + fakta personal dari chat disimpan:**
- **Bug dobel**: di `repl.js` blok casual/hybrid, setelah streaming (`streamChunk`)
  ada `shell.api.endStream()` lalu `printAssistantReply(response)` — lewat
  `streamSink` teks yang sama di-stream lagi → reply muncul 2x. Plus
  `print('user')` dipanggil SETELAH endStream → urutan user/reply kebalik.
  Fix: `print('user')` sebelum `runCasual`, dan cuma `endStream()` setelahnya
  (tanpa `printAssistantReply`).
- **Bug memory**: chat casual ga pernah nyimpen fakta — cuma task path yang
  punya `ACTION: remember`. "panggil aku Kian" ilang → ditanya "siapa nama aku?"
  jawab "belum ada info di memori". Fix (`run-casual.js`): `extractPersonalFacts()`
  (pola `nama aku/namaku/panggil aku X`) → `executeRemember('nama', X, 'dari chat casual')`
  (dual-write: agent_decisions + memory graph note). Retrieval `loadTaskMemory`
  nemu "nama Kian" buat query "siapa nama aku?".
- Data user: fakta `nama=Kian` di-seed ke memory (biar chat yang sekarang ikut bener).
- Test: `tests/test-casual-memory-m105.mjs` — **11 pass, 0 fail**.

**M106 — profil user selalu di-inject (nama kebaca walau query ga match TF-IDF):**
- **Bug**: `nama=Kian` udah tersimpan, tapi `loadTaskMemory('hai, siapa aku?')`
  ga nemu — query ga punya token "nama", jadi TF-IDF relevance 0. Model jawab
  "belum ada info tentang kamu".
- **Fix** (`src/core/task-memory.ts`): `loadProfileMemory()` — baca decisions
  dengan key profil (`nama|namaku|panggilan|nama_user|profil|umur|kota|...`),
  gak tergantung kemiripan query. `run-casual.js` inject blok
  `Profil user (ingat ini):` ke `CASUAL_SYSTEM` tiap kali.
- Test: `tests/test-profile-memory-m106.mjs` — **7 pass, 0 fail**.

**M107 — kegagalan yang udah terpulihkan ga nge-block `done` selamanya:**
- **Kejadian nyata**: task "buat hello.py lalu jalankan" — file dibuat & dijalankan
  sukses (`halo dari KIAN`), tapi model sempat coba `write` lagi → gagal ("target
  sudah ada — write tidak boleh overwrite"). Gate `evaluateCompletion` /
  `verifyCompletion` pakai `history.find(verified===false)` → satu kegagalan lama
  nge-block `done` selamanya → loop 25× → 429.
- **Fix** (`src/core/completion-gate.ts`, `src/verifier.ts`): `unresolvedFailure()`
  — kegagalan dianggap pulih kalau ada aksi `verified:true` SETELAHNYA dengan
  target yang sama atau action yang sama. Kegagalan tanpa pemulihan tetap nolak.
- Test: `tests/test-gate-recovery-m107.mjs` — **6 pass, 0 fail**.

**M108 — TUI/UX: command palette + spacing:**
- **Command palette**: saat input mulai `'/'`, muncul daftar command dari
  `command-registry.js`. Navigasi ↑↓ pilih, Tab lengkapi, Enter jalan,
  Escape batal. Command yang butuh argumen (`/plan`, `/squad`) otomatis
  dikasih spasi setelah nama.
- **Spacing**: `marginTop={1}` antara header/main/footer; blank line
  antara user/assistant message di MainContent (ga nempel).
- `command-registry.js`: tambah 6 command yang dipakai repl (`/memory`,
  `/tools`, `/plugin`, `/task`, `/clear`, `/setup`) — sekarang 27 command.
- Test: `tests/test-tui-ux-m108.mjs` — **18 pass, 0 fail**.

**M109 — tool + skill dari memory (agent bikin plugin + skill sekaligus):**
- **Skill system** (`src/core/skills.ts`): `listSkills()`, `readSkill(name)`,
  `writeSkill({name, description, body})`, `deleteSkill`, `formatSkillsForPrompt()`.
  Skill disimpan sebagai `.md` file di `~/.kian_data/skills/<name>.md` dengan
  frontmatter YAML. Index skill di-inject ke `getSystemPrompt()`.
- **Action baru: `make_tool`** — 24th action (23 + done). Agent bisa nulis
  plugin + skill dari memory dalam satu langkah.
  - `NAME`: nama snake_case
  - `SUMMARY`: 1 baris deskripsi (→ plugin summary + skill description)
  - `DESCRIPTION`: body skill (→ file .md)
  - `CODE`: body fungsi `run(ctx)` (→ plugin .mjs)
  - Executor nulis file `.mjs` ke `~/.kian_data/plugins/`, file `.md` ke
    `~/.kian_data/skills/`, lalu `loadPlugins()` → tool langsung terdaftar.
  - Prompt otomatis include hint: "kalau ada prosedur berulang di memory,
    bikin tool baru dengan ACTION: make_tool".
- **Registry bump**: 23 action + done → 24 tool. Plugin mode test di-update
  (26 → 27 plugin mode full).
- Test: `tests/test-memory-plugins-m109.mjs` — **25 pass, 0 fail**.
- Suite: **2317+ pass, 0 fail, 153+ file**; tsc 0.

**M109b — Memory Supersede Langsung (patch MAX 2026-12-21):**
- Bug regresi: koreksi "ungu tua → hijau zamrud" kalah sama nilai lama karena
  supersede cuma terjadi di evolve pass (batch saat idle) — recall yang datang
  sebelum evolve jalan lihat 2 note sama-sama `is_latest=1`, model pilih salah.
- Supersede key sama sekarang LANGSUNG saat `remember`, bukan nunggu evolve.
  Remember identik (key+value sama persis, sudah latest) skip antrian evolve.
- `SELECT rowid, *` di semua query memory — `seq` beneran kebaca (>0),
  tie-break same-ms di evolve & retrieval jalan.
- Recency bonus retrieval (maks 0.3, meluruh ~30 hari) + tie-break skor sama
  pilih yang lebih baru.
- Test: `tests/test-memory-supersede-m109.mjs` — **6 pass, 0 fail**.
- Suite: **2296 pass, 0 fail, 152 file**; tsc 0. Commit `2c0e36b`.

**M109c — /update command + registry urut abjad:**
- `/update` di repl: `git pull origin master` via execSync, hasil ditampilkan,
  restart suruh manual. Jalan di TUI & TTY.
- `command-registry.js`: semua 27 command urut abjad.
- Test: `tests/test-tui-ux-m108.mjs` — **20 pass, 0 fail**.
- Commit `c886c59`.

**M110 — KIAN sebagai MCP server (15 built-in tools):**
- `mcp/server.js`: stdio JSON-RPC 2.0 server — KIAN sendiri jadi MCP server
  untuk Claude Code, Codex, Hermes, dll.
- 15 tool: `kian_status`, `kian_tools`, `memory_remember`, `memory_recall`,
  `memory_list`, `memory_evolve`, `skill_list`, `skill_read`, `skill_write`,
  `skill_delete`, `file_read`, `file_write`, `file_list`, `glob_find`,
  `grep_search`, `shell_exec`.
- Jalankan: `kian mcp` (stdio transport, 1 JSON per baris).
- File ops pake guard `isSafePath` (workspace root).
- `shell_exec` bisa dimatikan via env `KIAN_MCP_NO_EXEC=1`.
- `bin/kian` + `index.js --help`: tambah entry `kian mcp`.
- Test: `tests/test-mcp-server-m110.mjs` — **53 pass, 0 fail**.
- Suite: **2382 pass, 0 fail | 155 file**; tsc 0.

### WS-2 — TUI v2 (fondasi visual)
- Buang `src/tui.js` (ANSI manual, sumber bug/flicker) — replace penuh.
- Selamatkan arsitektur `renderer/Shell.tsx` (dumb shell + ShellApi
  boundary ke repl.js) dan kembangkan.
- Komponen baru: `Trace.tsx` (tool-call bullet + hasil terkompres `└`),
  `Spinner.tsx` (braille frames), `DiffBlock.tsx` (+/− inline),
  `StatusBar.tsx` (model/ctx%/mode/evolve queue/cost),
  `MarkdownText.tsx`. Streaming text per-chunk via Ink state.
- Layout adaptif: mobile (Termux, single column) dan desktop (≥100 kolom
  → sidebar TASKS/SESSION/GIT/MODEL/EVOLVE).
- Signature: session replay dari task-journal.
- Build berat (test suite, typecheck, bundling) jalan di cloud machine
  `kian-build` (InstaBox, Node 26.15) — HP hanya edit + push. Alur:
  edit di HP → push github → pull+build+test di cloud → fix balik.

### WS-3 — Cross-platform
- Audit dependency native (target: nol), path handling (win32!), CI
  matrix Ubuntu/macOS/Windows di GitHub Actions.
- Termux tetap platform rujukan; OS lain "unproven" sampai CI hijau.

**M72 hasil faktual (CI hijau = bukti, bukan klaim):**
- `.github/workflows/ci.yml` — matrix ubuntu/macos/windows × node 22/24/26
  + job typecheck terpisah. ✅ ubuntu 22/24/26, macos 24/26, typecheck hijau.
- ✅ **Nol native dependency** (ink/react/chalk/dotenv pure JS).
- ✅ `node:sqlite` built-in (unflagged sejak Node 22.13) → engines bumped
  `>=22.5`.
- **BUG PRODUKSI ketemu & diperbaiki**: `isSafePath` banding `realpath(file)`
  vs ALLOW_ROOT unresolved → di macOS (/var, /tmp = symlink ke /private/*)
  SEMUA file workspace ditolak. Fix: realpath-kan ALLOW_ROOT juga.
- **CI gotcha**: package `is-in-ci` (dipakai ink) aktif kalau env punya CI →
  ink cuma nulis frame terakhir → capture kosong → test renderer mati.
  Fix: preload `tests/ci-off.mjs` (set CI=false sebelum ink di-import).
- **Windows SEKARANG HIJAU** (semua node 22/24/26). Yang diperbaiki:
  - shell per-platform (Git Bash > cmd.exe) + `K_BASH_SHELL` override
  - `pathToFileURL` untuk argumen `--import` & dynamic import path absolut
    (backslash = import gagal resolve)
  - `env-intel`: `df -k` → `fs.statfsSync` (cross-platform, tanpa shell)
  - `install-check`: `command -v` → cek PATH langsung (PATHEXT aware)
  - `db.ts` + `task-journal.ts`: hormati `HOME` (Windows `os.homedir()` =
    USERPROFILE, jadi test sandbox HOME ga kepengaruh)
  - runtime python: **probe `--version`** — existensi ≠ bisa jalan (Windows
    Store "python3" alias nge-launch Store, bukan interpreter)
  - test path: `URL.pathname` → `fileURLToPath` (pathname = "/D:/..." → join dobel)
  - `pwd` Git Bash (MSYS /tmp) vs Node tmpdir (C:\...\Temp) → banding via
    kandidat `pwd -W`
- **macOS**: bug produksi `isSafePath` (realpath vs ALLOW_ROOT unresolved →
  semua file workspace ditolak karena /var,/tmp symlink) → realpath-kan root juga.

### WS-4 — Agent Tools & Runtime (2026-12-16, kekurangan terbesar SPEC v0.2)
Kekurangan: SPEC lama mendefinisikan interface & tampilan, tapi tidak
mendefinisikan PERTUMBUHAN KEMAMPUAN. 15 built-in action (read, bash,
web_search, mcp_call, dll) itu warisan era milestone, bukan desain.
Yang tidak ada: runtime eksekusi kode terstruktur (python/node), dan
daftar action hard-code di prompt (tool baru = edit prompt + parser).

- **T1 — `python` + `node` action**: agent menulis kode di field CODE,
  sistem jalankan `python3 -` / `node -` via stdin. Timeout 30s +
  kill, output capped. KONTRAK: hasil di-`print` = hasil step.
  Python resolve runtime saat eksekusi (PATH → fallback system path
  Termux), BUKAN hardcode — python3 di device user bisa venv.
  Keamanan: setara `bash` — approval di mode SAFE, masuk action-policy.
  Fallback: runtime tidak ada → action dimatikan + agent diberi tahu.
- **T2 — Dynamic tool registry**: daftar action di-generate dari
  registry (bukan hardcode prompt). Tool baru = register + otomatis
  masuk prompt. (bisa masuk v0.1 kalau kuat, boleh ke v0.2)
- **T3 — MCP-first expansion**: tool berat/eksternal tetap lewat MCP
  (pola instabox sudah jalan). Built-in hanya untuk yang murah & lokal.
  **✅ selesai (M86)** — MCP tools first-class di prompt (formatter dibatasi),
  aturan MCP-FIRST, refresh pool sekali kalau tool tak dikenal, `/tools mcp`.

## Keputusan Arsitektur (FINAL, jangan didebat ulang tanpa alasan baru)

- **Storage:** SQLite lokal via `node:sqlite` untuk conversation log dan memory.
  JSON file (`~/.kian_data/connections.json`) untuk MCP plugin registry —
  dipilih karena human-readable dan mudah di-inspect/edit manual.

- **Provider cascade (7 provider):** xKiroCoder (Qwen3-Coder-Plus) → Gemini
  (3.1 Flash-Lite) → xKiro (DeepSeek-v4-Pro) → OpenRouter (Nemotron-550B) →
  Nvidia (Laguna) → Mistral → Groq. HuggingFace dihapus (kredit habis).
  `/model <key>` untuk switch primary. `_primaryKey` di providers.js mengatur
  urutan cascade tanpa ganti code. Model names di `.env`, bukan hardcode.
  
  **BARU — Provider Registry (2026-08-28):** Provider config sekarang disimpan
  di `.settings.json` root repo (JSON array), dikelola via command `/auth`
  (add/remove/use/key). API keys plaintext dengan `chmod 600`. Atomic write
  menggunakan `.tmp` file. `src/providers.js` membaca dari registry secara dinamis.

- **Memory architecture — 4 layer, semua IMPLEMENTED:**
  1. Instructions — `AGENT.md` di root, inject ke system prompt tiap task
  2. Durable Memory — `agent_decisions` + `agent_learning`, via `ACTION: remember`
  3. Session History — tabel `conversations`, pruning otomatis via distilasi
  4. Safety/Rollback — SQLite snapshot sebelum edit, `/rollback` command

- **Action types agent:** `edit`, `bash`, `done`, `read`, `list_dir`,
  `remember`, `mcp_call`, `chat` (casual reply tanpa step ceremony)

- **Intent routing:** Sebelum `runTask`, input diklasifikasi via LLM classifier
  (`lib/intent.js`) → `casual` / `task` / `hybrid`. Casual: direct reply via
  `runCasual()`. Hybrid: casual dulu lalu tanya apakah mau eksekusi.

- **Chat interface (REPL):** `node index.js` atau `node index.js --debug`.
  Commands: `/exit`, `/rollback [filepath]`, `/model [key|list]`, `/usage`,
  `/connect` (MCP plugin manager — IN PROGRESS, lihat M10), `/auth` (provider
  manager — DONE, lihat di atas).

- **MCP architecture — IN PROGRESS (M10):**
  Plugin system berbasis registry JSON, bukan hardcode URL. Struktur folder:
  ```
  mcp/
  ├── registry.js   ✅ DONE — load/save connections.json, CRUD operations
  ├── client.js     ✅ DONE — multi-server client, replace lib/mcp.js
  └── catalog/
      ├── index.js  ⬜ TODO — known connectors catalog
      └── ktools.js ⬜ TODO — K's Tools connector
  ```
  `mcp/registry.js` sudah selesai dan siap dipakai. Langkah berikutnya:
  buat `mcp/catalog/` dan `/connect` command.

- **Package safety (M8):** `lib/package-safety.js`. npm registry check,
  threshold: 404 → block, published < 30 hari → warn, downloads < 1000/week
  → warn. Known-bad list: kv, cacheable. pkg: apt-cache search check.

- **Code style:** Pure ESM. JSDoc untuk type annotations (TS-ready — bisa
  migrate ke TypeScript kapanpun dengan rename .js → .ts + tsconfig, tanpa
  ubah logic). Tidak pakai TypeScript sekarang karena overhead di Termux.

## Keamanan
- API key/token TIDAK di-commit. Pakai `.env` via dotenv (untuk default seeding)
  atau di `settings.json` (untuk runtime provider config). `settings.json`
  di-`chmod 600` dan disimpan sebagai `.settings.json` di root repo.
- `.gitignore` cover `.env`, `~/.kian_data/` (sudah di luar repo), config pribadi.

## Batasan Lingkungan (Android/Termux)
- Node.js murni. No native modules (better-sqlite3, dll — gagal di ARM/Bionic).
- Android background killer: agent hanya reliable di foreground.

## Cara Kerja Tim
- Satu AI driver per unit kerja. Commit setelah tiap unit selesai.
- Format laporan: **FACT** / **FINDING** / **PROPOSAL** / **DECISION** / **ACTION**.
- Jangan ubah file tanpa DECISION eksplisit. Kalau state gak jelas: STOP, minta
  `git status` + `git log` + baca SPEC ini dulu.
- Kalau ada file baru yang dibuat: update SPEC ini juga.

## Struktur Folder (current — 2026-08-28 setelah restrukturisasi)
```
KIANNNNN/
├── src/                      ← Sumber utama (source of truth)
│   ├── commands/
│   │   ├── model.js         ✅ handleModel()
│   │   ├── usage.js         ✅ handleUsage(stats)
│   │   ├── connect.js       ✅ handleConnect() (MCP)
│   │   └── auth.js          ✅ handleAuth() — BARU
│   ├── prompts/
│   │   └── system.js        ✅ SYSTEM_PROMPT
│   ├── utils/
│   │   └── fs.js            ✅ readFileSafe, listDirSafe, loadAgentMd, isSafePath (security)
│   ├── run-casual.js        ✅ runCasual() — di-extract dari index.js
│   ├── run-task.js          ✅ runTask() — ReAct loop, M12 MAX_LOOPS via env
│   │                            + M14: param opsional `agentConfig` (agent ber-role)
│   ├── agents.js            ✅ M14 — Agent registry (agent = config, bukan class)
│   ├── orchestrator.js      ✅ M14 — state active-agent + runInstruction() (fan-out menyusul)
│   ├── repl.js              ✅ REPL loop & command router (+ /agent command)
│   ├── providers.js         ✅ dynamic cascade dari settings.json
│   ├── providers-registry.js ✅ load/save settings.json, atomic write, chmod 600
│   ├── db.js                ✅ SQLite
│   ├── diff.js
│   ├── distill.js
│   ├── intent.js
│   ├── package-safety.js
│   ├── plan.js
│   ├── search.js            ✅ web search (Serper→Tavily)
│   └── ui.js                ✅ TUI formatting
├── lib/                      ← Salinan dari src/ (backward compatibility, nanti dihapus)
│   ├── commands/...
│   ├── prompts/...
│   ├── utils/...
│   └── ... (salinan semua file src/)
├── mcp/                      ← MCP plugin system
│   ├── registry.js          ✅ DONE
│   ├── client.js            ✅ DONE
│   └── catalog/             ⬜ TODO
├── tests/                    ← Test files (14 file, suite 163 pass)
│   ├── helpers/
│   │   └── mock-mcp-server.mjs  ✅ mock MCP Streamable HTTP (JSON+SSE)
│   ├── test-mcp.mjs         ✅ live-check; SKIP exit 0 kalau environment mati
│   └── test-mcp-client.mjs  ✅ kontrak client vs mock (self-contained, 24 pass)
├── bin/
│   └── kian                 ✅ executable
├── AGENT.md
├── index.js                 ✅ entry point (ramping, < 30 baris)
├── package.json
└── SPEC.md
```

## M18 — UI Upgrade, Streaming, npm Global, MCP Catalog (2026-10-20)

Empat kerjaan, semuanya udah terverifikasi (test), bukan klaim kosong.

### 1. Streaming response (`src/providers.js` + `src/run-casual.js`)
- `makeOpenAICompatible` sekarang nerima argumen ketiga **opsional** `onToken`.
  **Signature `ask(systemPrompt, userPrompt)` TETAP sama** — kalau `onToken`
  gak dikasih, jalurnya masih `await res.json()` kayak dulu. Ini sengaja:
  biar test lama yang nge-mock `askWithFallback` gak pecah.
- Kalau `onToken` dikasih → POST pakai `stream: true`, baca SSE
  (`data: {...}` per baris), tiap `choices[0].delta.content` dipanggil ke
  `onToken`, dan **full text tetep di-return** (biar caller lama aman).
- Dukungan provider non-SSE: kalau `Content-Type` bukan `text/event-stream`,
  fallback baca JSON penuh lalu kirim sekali ke `onToken`.
- **BUG NYATA YANG KETEMU & DIBENERIN:** dulu URL dibangun pakai concat string
  (`baseUrl + '/chat/completions'`). Kalau `baseUrl` punya query string
  (mis. `http://host/?mode=reasoning-only`), hasilnya jadi
  `http://host/?mode=reasoning-only/chat/completions` — query rusak.
  Sekarang pakai `new URL()` + `pathname` (query dipertahankan, `/chat/completions`
  digabung ke path). Ini fix bug lama, bukan cuma buat streaming.
- `src/run-casual.js`: reply casual sekarang stream kata-per-kata ke stdout.
  Blok ` thinking...</think>` **disaring real-time** (ditahan sampai ketemu
  penanda tutup, sisanya baru dicetak). Tombol matiin: `K_STREAM=0`.
- `run-task.js` **sengaja TIDAK** di-streaming: output-nya terstruktur per-step
  (label + diff + approval), kalau di-stream malah bikin berantakan.

### 2. npm global (`package.json` + `bin/kian`)
- `package.json` dikasih field `bin`: `kian` → `./bin/kian` (alias `ksrouter` dihapus di M46).
  Tanpa field ini `npm link` gak bikin command apa-apa.
- `npm link` udah dijalanin. Verifikasi: `which kian` →
  `/data/data/com.termux/files/usr/bin/kian` (symlink ke
  `../lib/node_modules/kian-cli/bin/kian`), dan `kian` dipanggil dari
  luar repo (`cd /tmp`) → banner + REPL jalan normal.
- Command `kian` bisa dipakai dari folder manapun tanpa `cd ~/KIANNNNN` dulu.

### 3. MCP catalog (`mcp/catalog/`)
- `ktools.js` — entry connector `id: 'ktools'`, `url: null` (URL **wajib dari
  env `MCP_SERVER_URL`**, gak boleh hardcode di source biar aman di-commit).
- `index.js` — export `CATALOG`, `resolveCatalog(env)`, `findInCatalog(id)`.
  `resolveCatalog` buang entry yang env-nya belum diisi → user gak ditawarin
  connector mati.
- `src/commands/connect.js` di-upgrade pakai `resolveCatalog()` (dulu pakai
  `CATALOG` mentah yang masih ada `c.url &&` — jadi entry env-based kekalik skip),
  plus subcommand baru:
  - `/connect catalog` → daftar connector yang env-nya udah siap
  - `/connect catalog add <id>` → tambahin connector dari catalog
- `mcp/catalog/mcp-catalog-index.js` (file duplikat lama, gak di-import siapa pun)
  **dihapus**.

### 4. Test baru
- `tests/test-streaming.mjs` (106 baris) — **12 pass**: mock SSE server nyata
  (`tests/helpers/mock-sse-server.mjs`, zero-dep `node:http`), ngecek jalur
  streaming real (chunk-per-chunk, urutan chunk, full text di-return,
  fallback provider non-SSE, URL query string gak rusak, mode reasoning-only
  tetep throw kalau kosong). **Self-contained**: nyalin repo ke tmp sebelum
  import, jadi `.settings.json` asli gak ke-overwrite.
- `tests/test-mcp-catalog.mjs` (16 pass) — ngecek env kosong → entry dibuang,
  env terisi → entry lengkap, `envKeyVar` kebaca, `findInCatalog`, dan
  file duplikat udah gak ada.

**Catatan verifikasi:** blok "12 pass / 16 pass" ini udah dijalanin beneran
dan itu output asli, bukan estimasi.

### 5. Mode approval (`src/modes.js`) — SAFE / WELL-WELL / YOLO (2026-10-20)

Satu modul aturan, dipakai BERSAMA oleh REPL dan bot Telegram — biar perilaku
dua surface gak bisa beda. Dulu aturan approval cuma ada di `askApproval`
masing-masing file, jadi rawan divergen.

| Mode | edit | bash biasa | delete/rename/move | rm/sudo/dd/kill |
|---|---|---|---|---|
| `safe` (default) | tanya | tanya | tanya | tanya |
| `wellwell` | auto | auto | **tanya** | **tanya** |
| `yolo` | auto | auto | auto | auto |

- `decide(mode, { action, isDestructive })` balikin `{ auto, approved, reason }`.
  `auto:false` = caller WAJIB nanya manual kayak biasa.
- **Fail-closed:** mode gak dikenal / `undefined` → jatuh ke `safe`. Gak ada
  jalur di mana typo mode bikin aksi destruktif lolos.
- **Invariant yang dikunci test:** SAFE dan WELL-WELL **tidak pernah**
  auto-approve aksi destruktif. Diuji eksplisit lewat matriks 2 mode × 4 aksi
  destruktif + forceAsk dari `isDangerous()`.
- Command: `/mode` (lihat), `/mode safe|wellwell|yolo` (ganti). Alias:
  `ww`, `well-well`, `terabas`, `normal`, `default`.
- Ganti mode → `sessionAllowed` di-`clear()`, biar izin "allow for session"
  dari mode sebelumnya gak kebawa.
- Env override saat start: `K_MODE=wellwell`. Default tetap SAFE.
- YOLO kasih banner peringatan eksplisit di REPL + Telegram.
- Aksi destruktif dideteksi dari dua sumber: label aksi (`DESTRUCTIVE_ACTIONS`:
  delete/rename/move/remove) **dan** `forceAsk` yang dikirim `run-task.js`
  hasil `isDangerous(command)` (regex `rm`/`sudo`/`dd`/`chmod`/`kill`/uninstall).
- Test: `tests/test-modes.mjs` — **50 pass** (normalisasi alias, matriks
  keputusan, fail-closed, invariant destruktif, dan cek integrasi bahwa REPL +
  Telegram dua-duanya beneran import & panggil `decide`).

### 6. Auto-routing ke squad (`src/routing.js`) — 2026-10-20

Heuristik teks murni, **sengaja gak manggil LLM** — manggil LLM buat nentuin
"pake LLM lagi apa enggak" itu kontraproduktif: ongkosnya sama kayak langsung
ngerjain, tapi tanpa kepastian.

**Cara kerja:** kumpulin sinyal teks, terus cocokin ke aturan berurutan.

Sinyal yang dilacak:
- `sequences` — penanda ada ≥2 tahap ("lalu", "terus", "setelah itu", "then")
- `cross` — lintas disiplin ("riset ... bikin", "analisis ... implement")
- `research` — kata riset mendalam ("riset", "benchmark", "bandingkan")
- `reviews` — minta verifikasi ("review", "cek ulang", "verifikasi")
- `volumes` — task besar ("project", "fitur baru", "refactor", "migrasi")
- `simple` — task satu-action ("baca X", "list", "jelaskan", "apa itu")

Aturan keputusan (berurutan, yang pertama cocok menang):
1. Task simpel + ada kata urutan → **single** (jebakan: "baca X terus ringkas")
2. `cross` + `sequences` → **squad, high, gak nanya**
3. `cross` sendirian → **squad, medium, TANYA dulu**
4. `research` sendirian → **squad, medium, WAJIB tanya** (kata "riset" ambigu)
5. `sequences` + `volumes` + panjang ≥160 → **squad, high**
6. `sequences` + `reviews` → **squad, medium, tanya**
7. ≥2 `sequences` + panjang ≥160 → **squad, medium, tanya**
8. Sisanya → **single**. Ini mayoritas kasus, dan itu SENGAJA.

**Prinsip: konservatif.** Salah-route ke squad itu mahal (N panggilan LLM);
salah-route ke single cuma bikin user ketik `/squad` manual. Karena itu
default-nya single, dan `shouldAsk: true` dipasang di semua kasus ragu.

**Kontrol:** `/route` (status) · `/route on` · `/route off` · `/route test <task>`
Env: `K_AUTOROUTE=1` buat nyalain dari start. **Default MATI** — opt-in.

**Wiring:** di `src/repl.js`, routing jalan SEBELUM dispatcher `/squad`, dan
kalau keputusannya squad, dia nyuntik prefix `/squad ` ke instruction — jadi
cuma ada SATU jalur eksekusi squad, gak ada logika kedobel.

### Test yang nge-drive runtime, bukan cuma baca file (2026-10-20)

`tests/test-autoroute-runtime.mjs` — spawn REPL beneran lewat child_process.

Alasan file ini ada: `test-autoroute-wiring.mjs` (20 pass) cuma regex **baca
teks** `repl.js`, dan itu LOLOS padahal ada bug runtime beneran —
`instruction` awalnya `const`, jadi saat auto-routing nyuntik prefix `/squad`
REPL langsung mati `Assignment to constant variable`. Regex gak bisa nangkep
itu. Pelajaran: **test yang cuma baca file itu bukan verifikasi.**

Test runtime juga terpaksa kasih jeda antar baris stdin — REPL pakai TUI yang
nge-overwrite baris, jadi input beruntun cuma baris pertama yang diproses.

## NEXT SESSION START POINT
**Baca ini dulu sebelum kerja apapun.**

M14 (Multi-agent PoC) + M15 (protokol JSON) + M16 (fan-out eksekusi) +
M17 (Telegram Squad + hardening) selesai. **M18 (UI upgrade + streaming +
npm global + MCP catalog) selesai 2026-10-20** — lihat seksi M18 di bawah.
Sekarang multi-agent UDAH JALAN BENERAN **di dua surface**: REPL `node index.js`
dan Telegram `node src/telegram-bot.js` — dua-duanya punya `/agent /plan /squad`
+ approval yang aturannya SATU (`src/approval.js`). `/squad <task>` ngedekomposisi
task lewat `plan()`, nge-dispatch ke beberapa agent (researcher/coder/reviewer)
sesuai `dependsOn`, nerusin hasil antar worker, nerakit ringkasan akhir — dan
worker yang crash gak matiin squad (error isolation M17).
Input biasa masih single-agent (default lama).

Cara test manual di REPL:
- `/plan riset cara kerja offline search lalu bikin kodenya` (preview saja)
- `/squad riset cara kerja offline search lalu bikin kodenya` (preview → `y` eksekusi, `r` replan, `n` batal)
- `/agent` (lihat role), `/help` (daftar command)

Cara test manual di Telegram (butuh `TELEGRAM_BOT_TOKEN` + `TELEGRAM_ALLOWED_USER_IDS` di .env):
- `node src/telegram-bot.js` → chat bot: `/help`, `/plan ...`, `/squad ...`
- Setelah `/squad` atau auto-route: `/approve`, `/cancel`, atau `/replan` (pending plan kedaluwarsa 30 menit)
- Approval aksi individual di dalam task: balas `y` / `s` / `n` / `c <kondisi>` (timeout 120s otomatis tolak)

Yang bisa dikerjakan berikutnya:

1. ~~**Auto-routing + review + research + verification + environments + focused research:**~~ ✅ SELESAI — M19–M41 mencakup review, verification, parallel wave, environment preflight, runtime adapters, research engine + structured evidence, circuit breaker, task budget, dan compact context. Baca seksi M19–M41.

2. ~~**Aksi destruktif lain:**~~ ✅ SELESAI (`M21`) — `delete`, `rename`, `move`
   ada di `src/file-ops.js`. Termasuk fix `/rollback` yang dulu gak bisa
   pulihin file yang dihapus. Lihat seksi M21.

3. **Paralel dalam wave (optimalisasi):**
   - Setelah `askApproval` dibikin concurrency-safe (mutex/queue), tukar inner
     loop `executePlan` ke `Promise.allSettled`. Struktur wave udah siap.
   - CATATAN M17: approval Telegram punya busy-gate + state terpusat, jadi lebih
     gampang dikonversi ke paralel daripada approval readline REPL.

3. **Tolak/validasi task besar:** (sudah ada batch potential, belum dikerjakan)
   - Task yang butuh > `MAX_PLAN_TASKS` (4) subtask — sekarang `plan()` balikin
     ok:false + feedback. Bisa ditambah auto-split jadi batch, atau guide user
     buat pecah manual.

4. ~~**Cleanup (dari M10):** hapus `lib/` folder~~ ✅ SUDAH BERSIH (2026-10-19
   dicek: `lib/` gak ada di working tree, `mcp/client.js` sudah jadi pengganti
   `lib/mcp.js`).

5. ~~**Test MCP sehat lagi (dari M17):**~~ ✅ SELESAI (2026-10-19) — lihat
   FINDING MCP yang sudah RESOLVED.

## M20 — Parity Telegram + Guard Output + Intent Heuristik (2026-10-20)

Audit "apa yang kurang dari agent ini" menghasilkan 4 item yang bisa
dikerjakan (handle-able). Semua selesai di commit ini.

### 1. `bash` — maxBuffer & output bocor (BUG, bukan sekadar kurang)

Default Node `maxBuffer` = 1MB. Command dengan output lebih besar
**GAGAL** dengan `ERR_CHILD_PROCESS_STDIO_MAXBUFFER`:

- Pesan errornya cryptic → agent nyimpulin command-nya rusak, padahal cuma
  outputnya kegedean. Ini misdiagnosis, bukan error biasa.
- Jebakan KEDUA yang ketangkep waktu tes: jalur SUKSES gak ikut dipotong.
  `head -c 2000000 /dev/zero` lolos **utuh 2MB** ke LLM. Mahal + bikin
  konteks kotor.

Fix (`src/bash.js`):
- `MAX_BUFFER_BYTES = 8MB` — ceiling naik, jadi command wajar gak pernah kena.
- `MAX_OUTPUT_CHARS = 20000` — stdout & stderr **dua-duanya** dipotong di
  jalur sukses DAN error, dengan penanda `[...TRUNCATED n karakter...]`.
- Field `truncated: true` + `buffered: true` biar pemanggil bisa bedain
  "output kepotong" vs "command gagal".
- **Timeout dibaca PER-PANGGILAN** (`process.env.K_BASH_TIMEOUT_MS`
  dibaca di dalam `runCommand`, bukan di-`const` pas import). Sebelumnya env
  yang diubah setelah import gak ngefek — ketangkep tes timeout.
- Default timeout 120s (`K_BASH_TIMEOUT_MS` buat override).
- Kena maxBuffer → balikin `buffered:true` + pesan jelas, BUKAN throw mentah.

### 2. `read` — buta bagian file di atas 2000 karakter (BUG)

Dulu: file >2000 char dipotong `[...TRUNCATED]` dan **gak ada cara** baca
sisanya. Bug di baris 500 = invisible selamanya. Agent ngerjain file besar
dengan mata setengah ketutup.

Fix:
- `readFileRange(target, offset, limit)` di `src/utils/fs.js` — baca
  **jendela baris** (default 1..400, maks 2000 baris), output bernomor baris,
  plus footer yang ngasih tau sisa baris + `offset=` buat lanjut.
- `plan.js` parse `OFFSET:` / `LIMIT:` dari respons model. Nilai gak masuk
  akal (negatif/0) **DIBUANG**, bukan dipaksa jadi angka aneh — biar
  `readFileRange` pakai default-nya. Batas atas 2000 baris.
- Prompt `src/prompts/system.js` dikasih contoh `OFFSET`/`LIMIT`.
- `readFileSafe` TETAP ada (dipakai jalur lain) — `readFileRange` yang baru,
  bukan ganti total.

### 3. `intent.js` — hemat 1 LLM call per input

Dulu **SETIAP** input user (termasuk "halo kaccan") manggil LLM cuma buat
nentuin casual/task/hybrid. Itu satu panggilan penuh SEBELUM kerjaan mulai,
dan input teks doang jadi 2 call (classify + jawab).

Fix: `classifyIntentHeuristic()` — regex murni, **nol** panggilan LLM buat
kasus yang jelas. LLM cuma dipanggil kalau heuristiknya beneran ragu.
Signature `classifyIntent(input, askFn)` TIDAK berubah → caller aman.

Aturan yang dipakai (urutannya penting, ada tesnya):
- Hybrid (tanya + suruh) dicek **sebelum** task. Kalau task duluan,
  "tolong jelasin kenapa error lalu perbaiki" keburu dicap task.
- Realtime **wajib 2 syarat**: kata waktu + konteks cari info. Ini nutup bug
  nyata — kata `"tadi"` doang dulu bikin "aku tadi mimpi aneh" di-route ke
  agent otonom. "tadi" itu waktu lampau, bukan minta info terkini.
- Ragu → fallback **`casual`**, bukan `task`. Salah ke `task` = satu panggilan
  agent otonom penuh (mahal); salah ke `casual` = user cuma ngulang. Prinsip
  sama kayak routing: salah ke yang mahal itu boros.
- `confident:false` + `reason` dikembalikan biar caller bisa mutusin.

Hasil: dari 23 kalimat uji, **4** yang manggil LLM (dulu 23). 23/23 tebakan
tetap benar.

### 4. Telegram — parity sama REPL

Repo ini dua surface (REPL + Telegram). Telegram ketinggalan fitur baru —
`/route` **nol kayu** (grep balik 0). Dari HP user gak bisa kontrol apa pun.

Fix (`src/telegram-bot.js`):
- `/route` — status + `on` / `off`.
- `/route test <task>` — verdict routing **pakai `routeTask()` asli**, bukan
  logika tiruan.
- **Auto-routing ikut jalan di jalur pesan biasa**, bukan cuma command pasif.
  Task kompleks + `autoRoute` ON → langsung squad. Yang ragu → tanya dulu,
  jangan asal jalan.
- `describeRouting` bisa di-inject (buat tes).
- `/help` nyebut `/route` + `/route test` + `/mode`.

### Bug yang ketangkep lewat TES, bukan lewat baca kode

Semua ini kebukti cuma karena dijalanin beneran:

| Bug | Ketangkep oleh |
|---|---|
| `verdict.reasons` → field-nya `reason` (singular) | jalur squad Telegram **crash** |
| `describeRouting(verdict)` → nerima objek, bukan string | `/route test` error |
| `executePlan(p, ctx, deps)` → approval lewat `ctx.askApproval` | gue pake `onApproval` (salah) |
| stdout 2MB lolos utuh | tes bash jalur sukses |
| timeout env gak kebaca setelah import | tes `sleep 6` |
| `LIMIT: -5` → jadi `1` baris | tes parser planStep |

Pelajaran yang diulang dari sesi lalu: **tes yang cuma baca teks file bisa
PASS padahal runtime-nya crash.** `test-telegram-route.mjs` makanya ngejalanin
`handleMessage` yang sama kayak pesan Telegram asli masuk.

### Test

- `tests/test-intent.mjs` — 11 pass (tebakan + hitungan panggilan LLM).
- `tests/test-bash-read.mjs` — 42 pass (maxBuffer, truncate, timeout, range,
  parser planStep, guard `.env` masih hidup).
- `tests/test-telegram-route.mjs` — 34 pass (verdict asli, auto-route ON/OFF,
  ragu harus tanya, casual gak di-route).
- `run-suite.sh` diperbarui: rekap per-file + daftar file gagal.
- **Total suite: 388 pass, 0 fail, 21 file** (naik dari 307).


## FINDING Terbuka

**[RESOLVED 2026-10-19] `tests/test-mcp.mjs` exit=1 kalau server MCP mati:**
Dulu test itu LIVE-CHECK `discoverTools()` → 0 tool → `exit 1`, jadi suite
gagal tiap kali server lagi mati. Diperbaiki dua bagian:

1. `tests/test-mcp.mjs` (rewrite) — **health-check dulu**, lalu bedain:
   - 0 connection aktif (`~/.kian_data/connections.json` gak ada / kosong) →
     `SKIP exit 0` + catat. **Environmental, bukan regresi.**
   - ada connection tapi 0 tool terdiscovery (server mati/tidak terjangkau) →
     `SKIP exit 0` + catat.
   - MCP hidup → **wajib lewat**: tool pool non-empty, tiap tool punya
     `_serverUrl`/`_serverName`, `summarize` ada + punya `inputSchema`,
     `callTool` balikin hasil non-kosong, tool tak dikenal melempar error
     "tidak ditemukan".
2. **Kontrak client akhirnya keuji beneran** lewat 2 file baru:
   - `tests/helpers/mock-mcp-server.mjs` — mock MCP Streamable HTTP
     (zero-dep, `node:http`): `initialize`/`tools/list`/`tools/call`,
     handshake `mcp-session-id` (request selain initialize dengan session
     asal = `400 Unknown session`), tool `summarize` + `echo`, dan mode
     **SSE** via `?sse=1` (Content-Type `text/event-stream`).
   - `tests/test-mcp-client.mjs` — **24 pass**: discovery JSON dan SSE,
     session handshake, cache tool ke registry + `lastConnected`,
     `callTool` (mode poin/kalimat, arg passthrough), error propagation
     (arg wajib hilang → error server ke-propagate), server mati →
     `discoverTools()` balikin `[]` tanpa nge-throw.
   - **Isolasi wajib:** test nge-set `HOME` ke tmp **sebelum** import
     `registry.js` (registry ngitung path saat load), jadi
     `~/.kian_data/connections.json` user asli gak pernah ke-sentuh.

Hasil: suite penuh **163 pass, 0 fail, 14/14 file exit=0** (2026-10-19).

**[RESOLVED 2026-10-17] logStep crash kalau threadId=null (jalur mati):**
`logStep` di `db.js` kini DEFENSIF: shape legacy `{task, ...}` ternormalisasi
(`content ?? task`, `role ?? 'assistant'`), dan `threadId=null` → **skip dgn
return null** (thread_id NOT NULL + FK — tanpa thread gak ada tempat nyimpan),
bukan crash `ERR_INVALID_ARG_TYPE`. Dites di `tests/test-bugfixes.mjs` (15 pass).

**[RESOLVED 2026-10-17] Diff tidak akurat untuk file besar:**
`src/diff.js` **di-rewrite penuh**: prefix/suffix trim + **Myers O(ND)** (trace
backtrack ala Coglan, D-cap 500 + fallback block-replace utk sisa >3000 baris —
memory-safe di HP) + output **unified hunk** `@@ -a,b +c,d @@` context 3 baris
(gaya git; count=0 → start = baris sebelum). Insert/delete di tengah file besar
kini TIDAK bikin seluruh baris bergeser ke-flag. Test: `tests/test-diff.mjs` (12 pass).

**[RESOLVED 2026-10-17] Snapshot untuk file baru:**
**Akar masalahnya bukan cuma file baru — seluruh handler `edit` HILANG** sejak
commit `bff2c6a "fixed syntax error"` (30 Agt 2026) yang membuang 46 baris
(incl. `saveSnapshot`): sejak itu `ACTION: edit` diparse `plan.js` tapi TIDAK
PERNAH dieksekusi, dan snapshot gak pernah terisi untuk FILE MANA PUN (rollback
tanpa data total, bukan cuma file baru). Fix:
- Handler `edit` **dikembalikan** di `run-task.js` + diperkuat: guard
  `isSafePath` EKSPLISIT sebelum tulis (versi lama menulis walau baca ditolak =
  celah), mkdir parent, try/catch tulis, approval ditolak → catat `approved:false`.
- Schema `snapshots` + kolom **`is_new_file`** (CREATE baru + ALTER migrasi DB
  lama; baris lama DEFAULT 0 = benar utk semua snapshot historis). File baru →
  snapshot `content=''`, `is_new_file=1`.
- `/rollback` utk file baru = **konfirmasi HAPUS file** (balik ke kondisi
  "belum dibuat"), bukan tulis kosong. Lihat cabang `snap.is_new_file` di `repl.js`.
- Test: `tests/test-bugfixes.mjs` (15 pass: file baru/lama/blocked path/ditolak).

**[RESOLVED] lib/mcp.js masih aktif dipakai:**
Sudah diganti dengan mcp/client.js, import di index.js sudah update. `lib/mcp.js`
masih ada tapi tidak dipakai — akan dihapus setelah catalog selesai.

**[RESOLVED 2026-10-17] Diff tidak akurat untuk file besar — lihat detail di RESOLVED Diff (rewrite Myers) di atas.**

**[RESOLVED] Agent loop 10x untuk task mcp sederhana:**
Auto-done setelah single mcp_call kalau tidak ada continue-words di instruksi.

**[RESOLVED] Typosquatting pkg (APT/Termux):**
Sudah diimplementasi di lib/package-safety.js dengan Levenshtein distance.

**[RESOLVED] Agent bisa baca .env dan file sensitif:**
isSafePath() di lib/utils/fs.js sudah diperbaiki dengan path containment + blocklist.

**[RESOLVED] Provider config hardcode di providers.js:**
Sekarang dynamic dari settings.json via providers-registry.js dan /auth command.

## M22 — Review Rencana + Self-Correcting Execution (2026-10-20)

M22 menutup dua lubang besar setelah auto-routing dan aksi destruktif:

1. Rencana squad dulu langsung dieksekusi tanpa kesempatan user memeriksa
   pembagian role, brief, dependency, dan whitelist action.
2. Satu balasan model yang tidak punya format `ACTION:` membuat `planStep`
   throw sampai ke `runTask`; task mati walau langkah-langkah sebelumnya sudah
   selesai.

### Self-correcting `planStep`

`src/plan.js` sekarang punya `planStepWithRetry` (default maksimal 3 percobaan):

- `planStep` tetap mempertahankan kontrak lama; hanya error parsing yang diberi
  metadata `raw`.
- Balasan invalid dikirim kembali ke model bersama alasan kegagalan dan potongan
  balasan sebelumnya. Model diminta langsung memakai format `REASONING:` +
  `ACTION:` tanpa prose/markdown.
- Helper selalu resolve `{ ok, step, attempts }`; tiga kegagalan tidak melempar
  keluar loop. `run-task.js` mencatat kegagalan sebagai ringkasan terkontrol,
  mempertahankan history/progress sebelumnya.
- Jalur forced `done` setelah batas web search juga memakai retry; jika tetap
  gagal, task berhenti secara fail-closed sebagai `done`, bukan crash.

### Validasi makna rencana

`validatePlan()` sekarang memeriksa hal yang sintaks JSON tidak bisa tangkap:

- brief kosong/terlalu pendek;
- researcher/reviewer yang brief-nya dimulai kata kerja perubahan file;
- coder yang brief-nya meminta riset web;
- dependency yang berpotensi membaca hasil setelah perubahan.

Validator sengaja tidak memakai pencarian kata global: kata benda seperti
`"implementasi"` dalam brief riset yang berbunyi "fakta untuk implementasi"
tetap valid. Tes regresi untuk false-positive ini wajib ada.

`KNOWN_ACTIONS` diperbarui menjadi 11 aksi, termasuk `delete`, `rename`, dan
`move`.

### Gerbang review squad

Modul baru `src/plan-review.js` dipakai oleh REPL dan Telegram untuk menampilkan:

- jumlah task dan wave;
- role + brief lengkap;
- dependency;
- whitelist action tiap role.

REPL `/squad` sekarang: susun → preview → `y` eksekusi, `r` susun ulang,
`n` batal. Maksimal 3 kali replan. Telegram `/squad`, `/plan`, dan auto-route
menyimpan rencana pending per chat; `/approve` baru mengeksekusi, `/cancel`
membuang, `/replan` menyusun ulang maksimal 3 kali, dan pending plan kedaluwarsa
setelah 30 menit. Tidak ada eksekusi otomatis hanya karena route memutuskan
`squad`.

### Verifikasi M22

- `tests/test-plan-review.mjs`: **57 pass**.
- Runtime REPL nyata: preview tampil, `r` menghasilkan rencana baru, `y`
  menjalankan, `n` membatalkan tanpa eksekusi.
- Suite final: **516 pass, 0 fail, 23 file**.



Gate-nya udah lama ada di `src/modes.js` (`DESTRUCTIVE_ACTIONS`) tapi action-nya
belum pernah dibuat — jadi `/mode wellwell` punya aturan buat aksi yang gak bisa
dijalankan. Sekarang action-nya ada, dan gate-nya beneran kepakai.

### Kenapa dipisah ke `src/file-ops.js`

Handler destruktif gak boleh tersebar. Semua operasi lewat SATU pintu:
`inspectTarget` (lihat dulu) → `rejectReason` (boleh gak) → `applyFileOp`
(eksekusi). Kalau guard-nya ada di tiga tempat, cepat atau lambat ada yang
ketinggalan.

### Aturan yang dipegang

- **Lihat dulu, baru hapus.** `delete` nampilin isi file (baris bernomor) ke
  user sebelum minta approval. Hapus file tanpa nunjukin isinya = user
  approve sesuatu yang dia gak lihat.
- **Direktori gak kosong DITOLAK.** Bukan "dihapus rekursif". Kalau user
  memang mau rekursif, pakai `ACTION: bash` — biar approval command yang
  mutusin, bukan action ini diam-diam.
- **Gak ada file yang ditimpa.** `rename`/`move` ke `DEST` yang udah ada =
  gagal. Gak ada auto-overwrite, gak ada `-f`.
- **Snapshot WAJIB buat `delete`.** Gagal simpan snapshot = delete DIBATALKAN.
  `rename`/`move` gak butuh — file-nya masih ada, cuma pindah nama.
- **`rename`/`move` tanpa `DEST` → throw.** Parser fail-closed, bukan bikin
  langkah tanpa tujuan.

### BUG yang ketangkep: `/rollback` gak bisa pulihin file yang dihapus

`/rollback` yang lama cuma dirancang buat `edit`:

```js
const current = readFileSafe(filepath);   // file hilang -> "(file tidak ditemukan)"
...
fs.writeFileSync(filepath, snap.content); // nulis isi snapshot
```

Dua masalah nyata:

1. `is_new_file` cuma nangani file BARU → rollback = hapus file. Gak ada
   cabang buat file LAMA yang udah dihapus → harus DIPULIHIN.
2. `readFileSafe` di file yang hilang balikin string placeholder. REPL lama
   sempat nulis placeholder itu ke disk.

Fix (`src/repl.js`):

- File hilang + ada snapshot berisi → **PULIHIN**: bikin direktori induk kalau
  perlu, tulis ulang isinya, konfirmasi teksnya beda ("Pulihkan dari
  snapshot?").
- **Guard data-hilang:** snapshot KOSONG sementara file masih ada → rollback
  **DIBATALKAN**. Nulis `""` ke disk bukan rollback, itu menghapus isi file.

Jadi delete punya jalan pulang beneran, bukan cuma niat baik.

### Surface

- `src/file-ops.js` (baru, 176 baris)
- `src/plan.js` — parser `delete`/`rename`/`move` + `DEST` + label history
- `src/run-task.js` — handler + snapshot wajib + guard path
- `src/prompts/system.js` — format 3 action baru
- `src/repl.js` — fix `/rollback` (pulihin + guard snapshot kosong)

### Tes

`tests/test-file-ops.mjs` — **70 pass**. Nutup: gate per mode (wellwell tetap
nanya buat destructive), path diblokir, direktori gak kosong ditolak, DEST
ditimpa ditolak, DEST kosong ditolak, round-trip snapshot → hapus → pulihin,
dan guard snapshot kosong.

Suite total: **464 pass, 0 fail, 22 file**.
## M23 — Web Fetch untuk Riset Berbasis Halaman (2026-10-20)

Riset sebelumnya hanya memakai snippet dari `Serper`/`Tavily`. Itu cukup untuk
konsep umum, tapi gagal untuk cuaca, harga, status layanan, dan data lain yang
snippet-nya tidak memuat angka/detail yang diminta. M23 menambah jalur membaca
isi halaman sumber.

### Action baru: `web_fetch`

`src/web-fetch.js` menyediakan fetch tanpa dependency tambahan:

- hanya URL `http`/`https`;
- blokir loopback/private address dasar;
- timeout default 12 detik;
- batas body default 600 KB;
- hanya konten teks/HTML/JSON/XML;
- hapus `script`, `style`, tag HTML, dan decode entity dasar;
- HTTP error, timeout, binary, dan body terlalu besar fail-closed;
- hasil dipotong aman untuk konteks LLM.

`src/plan.js` mem-parse format:

```text
REASONING: snippet belum cukup
ACTION: web_fetch
URL: https://contoh resmi.example/data
```

History merender isi halaman dengan strategi head + tail supaya navigasi panjang
di awal tidak menutupi data cuaca/harga di bagian bawah. Terminal hanya menampilkan
preview maksimal 800 karakter; isi lengkap tetap disimpan di history untuk reasoning,
agar user tidak dibanjiri copy-paste halaman mentah.

### Aturan riset yang fleksibel

Prompt tidak lagi memaksa `web_fetch` setiap kali. Agent boleh:

- langsung `done` kalau snippet sudah cukup;
- `web_fetch` kalau butuh detail halaman;
- search sekali lagi kalau sudut pandang query pertama kurang tepat;
- menjawab jujur kalau sumber memang belum cukup.

Sebagai safety net, setelah dua `web_search` tanpa fetch, runner mencoba sampai
tiga URL kandidat (mendahulukan BMKG/domain resmi) agar model tidak berhenti di
URL saja ketika membutuhkan data spesifik. Kandidat yang gagal dilewati.

### Verifikasi M23

- `tests/test-web-fetch.mjs`: **12 pass**, termasuk HTML cleanup, URL guard,
  size limit, HTTP error, binary, timeout, dan parser `web_fetch`.
- Live fetch BMKG: HTTP **200**, teks halaman berhasil dibaca.
- Suite: **528 pass, 0 fail, 24 file**.

## M24 — Post-Action Verification: Agent Gak Boleh Asal Bilang Done (2026-10-21)

M24 menutup masalah paling penting setelah M23: agent bisa menjalankan aksi,
kemudian mengklaim `done` tanpa membuktikan hasil aktualnya.

### Aturan baru

`src/verifier.js` menjadi satu sumber aturan bukti:

- `edit`: baca ulang file dan cocokkan isi aktual dengan isi yang diminta;
- `bash`: wajib `ok:true` dan exit code `0`;
- `web_fetch`: isi halaman harus benar-benar terbaca;
- `web_search`: hasil sumber harus tersedia;
- `read`/`list_dir`: error eksplisit tidak boleh dianggap berhasil;
- `verifyCompletion`: summary kosong ditolak dan satu aksi dengan `verified:false`
  menutup gerbang `done`.

`run-task.js` sekarang:

- menandai hasil edit/bash/fetch dengan `verified`;
- mencatat bukti/verifikasi ke log;
- menampilkan `VERIFY_OK` atau error verifikasi;
- menolak `ACTION: done` jika masih ada aksi gagal atau summary kosong;
- mengirim instruksi koreksi ke model, bukan menerima klaim sukses mentah.

### Fail-closed

Verifier tidak mengarang hasil. Ia hanya menilai output aktual yang diberikan
runner. Kalau file hilang, exit code non-zero, fetch kosong, atau aksi gagal,
agent tidak boleh menutup task sebagai sukses.

### Verifikasi M24

- `tests/test-verifier.mjs`: **13 pass**.
- Suite: **541 pass, 0 fail, 25 file**.

## M25 — File Actions: write / append / mkdir (2026-10-21)

`src/file-ops.js` menjadi satu gate untuk aksi file baru:

- `write` hanya membuat file baru dan menolak overwrite;
- `append` hanya menambah isi file yang sudah ada;
- `mkdir` membuat direktori baru;
- path sensitif tetap diblokir;
- parent directory boleh dibuat otomatis;
- hasil dibaca/dicek ulang sebelum masuk history sebagai `verified:true`.

Parser dan prompt mendukung tiga format baru. Coder mendapat whitelist ketiganya,
sementara researcher tetap read-only. Semua aksi baru punya preview dan approval
sebelum eksekusi.

### Verifikasi M25–M27

- file actions: **8 pass**;
- web hardening: **3 pass**;
- squad evidence review: **5 pass**;
- suite: **557 pass, 0 fail, 28 file**.

## M26 — Web Fetch Hardening (2026-10-21)

`src/web-fetch.js` sekarang:

- resolve hostname dan menolak DNS yang mengarah ke loopback/private/link-local;
- mengikuti redirect secara manual;
- memvalidasi setiap target redirect;
- membatasi jumlah redirect;
- tidak mengirim cookie/credential;
- tetap mempertahankan timeout, size limit, dan content-type guard M23.

## M27 — Final Squad Evidence Gate (2026-10-21)

Final squad result sekarang tidak otomatis dianggap sukses hanya karena semua
worker mengembalikan string. `src/squad-review.js` menolak ringkasan final kalau:

- hasil kosong;
- ringkasan final kosong;
- worker punya `verified:false`;
- worker tidak membawa `evidence`.

`executePlan()` menandai hasil worker dengan `verified`, `evidence`, dan `error`.
Worker yang crash tetap dikarantina agar task lain bisa lanjut, tetapi seluruh
squad dilaporkan `ok:false` sehingga tidak ada klaim sukses palsu.

## M28 — Parallel Wave + Approval Queue (2026-10-21)

Task independen dalam satu wave sekarang dijalankan paralel dengan
`Promise.allSettled`. Wave berikutnya tetap menunggu wave sebelumnya, sehingga
`dependsOn` tetap deterministik dan hasil dependency tetap tersedia.

Approval interaktif tidak ikut balapan. `src/approval-queue.js` menserialkan
semua approval FIFO, menjaga prompt Telegram tidak tertukar saat dua worker
meminta izin bersamaan. Queue tetap pulih setelah handler approval melempar error.

Worker yang gagal tetap dikarantina per task; agregasi evidence M27 tetap menahan
`ok:true` final kalau ada worker gagal atau tidak punya bukti.

Tes M28:
- approval queue: **6 pass**;
- parallel wave + dependency: **4 pass**;
- suite: **567 pass, 0 fail, 30 file**.

## M29 — Agent Environment Contracts + Preflight (2026-10-21)

Setiap role sekarang punya contract environment: command wajib/opsional,
environment variable tanpa membocorkan nilainya, path read/write, capability,
dan kebutuhan network. `preflightEnvironment()` menghasilkan `ready`,
`degraded`, atau `blocked` sebelum `runTask` role dijalankan.

- `blocked` menghentikan task dengan alasan deterministik;
- `degraded` tetap boleh jalan dan hanya melaporkan requirement opsional;
- secret hanya dicek ada/tidak, nilainya tidak pernah dikembalikan.

## Verifikasi M29–M32

- contract/preflight/language/toolchain: **13 pass**;
- suite: **580 pass, 0 fail, 31 file**.

## M30 — Multi-Runtime Execution (2026-10-21)

Toolchain runtime punya `runToolchain()` dengan approval, cwd eksplisit,
timeout, exit code, stdout, dan stderr. Output dapat diteruskan ke verifier;
command runtime tidak melewati bypass approval.

## M31 — Project Language Detection (2026-10-21)

`src/project-language.js` mendeteksi bahasa berdasarkan ekstensi file dan marker
project seperti `go.mod`, `package.json`, `tsconfig.json`, dan `pyproject.toml`.
Hasil diberi score deterministik dan tidak mengarang bahasa hanya dari prompt.

## M32 — Optional Python / Go / TypeScript Toolchain Adapters (2026-10-21)

`src/toolchains.js` mendefinisikan adapter eksplisit untuk Python, Go,
TypeScript, dan JavaScript. Node tetap menjadi host/orchestrator; runtime lain
hanya dipanggil sebagai capability terkontrol dengan timeout dan approval.
Python dan Go diverifikasi tersedia di environment ini. TypeScript dicatat
sebagai optional karena `tsc` belum terpasang.

## M33 — Tampilkan Preview Riset, Simpan Konteks Lengkap (2026-10-21)

Terminal hanya menampilkan preview pendek dari `web_fetch`, sementara isi halaman
masuk ke history untuk reasoning. Ini mencegah user dibanjiri copy-paste halaman.

## M34 — Fokus Data Riset, Bukan Copy-Paste Halaman (2026-10-21)

M33 sudah membatasi preview terminal, tetapi halaman BMKG masih membawa
navigasi panjang ke history sehingga model dapat terdistraksi atau menjawab
bahwa data tidak tersedia. M34 menambah `focusWebText()`:

- membuang menu/navigasi/footer umum;
- mempertahankan kota, kondisi cuaca, suhu, kelembapan, dan istilah query;
- menyimpan teks fokus bounded untuk reasoning;
- preview terminal tetap pendek.

Test `tests/test-web-focus.mjs`: **8 pass**. JSON weather juga diflatten menjadi evidence (`temp_C`, `humidity`, `weatherDesc`) agar fallback summary tidak kosong. Suite: **588 pass, 0 fail, 32 file**.

## M36 — Tangan Riset Sendiri: Jawaban Gak Boleh Mati Gara-Gara LLM (2026-10-21)

Gejala: agent sudah `web_fetch` halaman yang berisi suhu, tetapi tetap menjawab
"data belum tersedia" — atau bahkan kosong total ketika provider kena `429`.

Akar masalah: seluruh rangkuman bergantung pada satu panggilan LLM. Kalau LLM
menolak menyimpulkan, atau provider limit, evidence yang sudah terkumpul tidak
pernah dipakai.

Perbaikan M36:

- `buildResearchFallback(instruction, history)` menyusun jawaban **langsung dari
  evidence** yang sudah dikumpulkan, tanpa LLM;
- dipakai otomatis ketika model gagal total balas format (termasuk saat provider
  `429` / semua fallback habis);
- evidence memakai hasil `focusWebText` (JSON weather diflatten) sehingga angka
  tetap terbaca;
- output selalu menyebut sumbernya.

Prinsipnya: **riset tidak boleh bergantung pada satu titik kegagalan.** Kalau
modelnya mati, tangan risetnya tetap bekerja.

Test `tests/test-research-fallback.mjs`: **5 pass**. Suite: **593 pass, 0 fail, 33 file**.

## M37–M41 — Research Engine, Structured Evidence, Circuit Breaker, Budget, Compaction (2026-10-21)

Masalah sebelumnya: rangkuman riset sepenuhnya bergantung pada satu panggilan LLM,
provider 429 bikin seluruh jalur mati, dan konteks web mentah memicu rate limit.

### M37 — Research Engine (`src/research-engine.js`)
- `rankSources()` — prioritas sumber resmi (BMKG/.gov/wttr.in/weather.com).
- `runResearchPlan()` — search → ranking → fetch → packet, deterministik,
  bisa jalan tanpa LLM (dependency di-inject untuk test).
- `packetFromHistory()` — history `web_fetch` sukses → packet (entry error di-skip).

### M38 — Structured Evidence
- `buildEvidencePacket()` — `{topic, fetchedAt, facts[], sources[], confidence}`.
- `extractFacts()` — normalisasi kunci (temperature/humidity/condition/wind_speed/
  pressure/visibility) dengan provenance per fakta (URL sumber).
- `renderPacket()` — teks ringkas siap-prompt berisi fakta + sumber.
- `buildEvidenceFallback()` — jawaban riset dari fakta terstruktur; kalau gak ada
  fakta, jatuh ke `buildResearchFallback` lama.

### M39 — Provider Health / Circuit Breaker (`src/provider-health.js`)
- `raceProviders` mengecek `providerHealth.isAvailable(key)` — provider yang
  kena 429/rate-limit di-cooldown 60 detik, TIDAK dipanggil ulang.
- Error match `429|rate limit|too many requests|retry-after` → `recordFailure`
  (dengan parsing `retry-after`); sukses → `recordSuccess` (tutup circuit).
- Snapshot state TIDAK pernah memuat API key.

### M40 — Task Budget (`src/task-budget.js`)
- Per task: `maxSteps`, `maxSearches` (default 2, `K_MAX_SEARCH`),
  `maxFetches` (default 3, `K_MAX_FETCH`), `maxProviderCalls`.
- `budget.consume('search'|'fetch')` di semua jalur web — termasuk safety net
  auto-fetch. Habis → paksa rangkum dari evidence, bukan loop nunggu error.
- Alias tunggal/jamak diterima (`step`/`steps`, dst), fail-closed.

### M41 — Compact Context (`src/research-context.js`)
- `compactResearchContext(packet, {maxChars})` — fakta + sumber dalam bentuk
  pendek untuk forcedInstruction, menggantikan evidence mentah 3000+ char.
- `focusWebText` JSON walk: wrapper `{value: "..."}` (weatherDesc) kini dirender
  dengan nama parent key → `weatherDesc: Smoky haze`, bukan `value: ...` polos.

### Perbaikan bug terkait
- Jalur forced-done sebelumnya bisa `return step.summary` = `undefined` (step
  masih `web_search`); kini selalu `forcedStep.summary` atau evidence fallback.
- Forced-summary fallback memakai `buildEvidenceFallback`, bukan
  `searchSummaries` mentah.

### Verifikasi M37–M41
- `tests/test-research-core.mjs`: **20 pass** (engine, packet, health, budget,
  compaction, glue).
- `tests/test-provider-health-wiring.mjs`: **5 pass** (cascade + circuit).
- `tests/test-web-focus.mjs`: **9 pass** (parent-key label).
- **Live test tanpa LLM**: fetch `wttr.in/Jakarta` nyata →
  `temperature: 38 C, humidity: 43 %, condition: Smoky haze, wind_speed: 22 km/h`,
  sumber tercantum.
- Suite: **619 pass, 0 fail, 35 file**.

## M43 — Delegated CLI Agents (Qwen / Claude / Antigravity) (2026-10-22)

KIANNNNN sekarang dapat mendelegasikan subtask terkontrol ke CLI agent yang
sudah terpasang di environment: `qwen`, `claude`, atau `agy` (Antigravity).

`src/delegate-cli.js` menyediakan:

- deteksi executable via `command -v`;
- command builder per CLI dengan `-p`, output JSON, sandbox, model/effort,
  `--add-dir`, dan opsi schema/mode yang didukung;
- parser output JSON/text ke `{ok, summary, data}`;
- timeout 120 detik, cwd eksplisit, max buffer 10 MB;
- error non-zero/timeout fail-closed;
- injected `spawnFn` untuk test tanpa menjalankan agent eksternal.

Action baru:

```text
REASONING: <alasan>
ACTION: delegate
AGENT: <qwen|claude|agy>
TASK: <task lengkap>
```

Runner tetap memegang approval KIANNNNN sebelum subprocess dijalankan. Agent
eksternal tidak dipercaya sebagai bukti final: hasil masuk history dengan
`verified: true` hanya sebagai bukti bahwa subprocess selesai menghasilkan
output; pekerjaan file tetap perlu dibuktikan lewat verifier KIANNNNN.
Agent yang tidak terdaftar ditolak, dan budget provider-call berlaku.

Test M43:

- `test-delegate-cli.mjs`: **21 pass**;
- `test-delegate-parser.mjs`: **5 pass**;
- full suite: **645 pass, 0 fail, 37 file**.

## M44 — Self-Healing Harness & Strict Verification (2026-10-22)

M44 memperkuat prinsip: agent tidak boleh berhenti hanya karena mengklaim
selesai. Self-verification sekarang dipaksa di execution layer.

- `src/task-state.js`: checklist internal (`pending`/`completed`). `done` ditolak
  jika ada item pending.
- `lintAfterWrite()` di `src/file-ops.js`: file JS/MJS/CJS otomatis dicek dengan
  `node --check` setelah write/edit/append. Syntax error memicu rollback ke isi
  sebelumnya dan masuk sebagai `user_condition` yang memaksa koreksi.
- Bash dan delegate failure otomatis diubah menjadi `user_condition` eksplisit;
  agent wajib memperbaiki atau mencoba pendekatan lain sebelum `done`.
- Delegate result dinormalisasi menjadi artifacts, changed_files, tests, dan
  tests_passed. `verified` hanya true jika artifacts ada dan seluruh test punya
  exit code 0; summary saja tidak cukup.
- `run-task.js` menyimpan structured delegate evidence ke history.

Verifikasi M44:

- task-state: **7 pass**;
- structured delegate: **7 pass**;
- full suite: **659 pass, 0 fail, 39 file**.

## M45 — Ink Live Squad UI (2026-10-22)

UI squad sekarang event-driven dan punya renderer Ink opsional.

- `src/squad-ui.js` menyimpan state UI yang terpisah dari execution/safety core:
  task, wave, agent status, evidence, summary, dan error.
- `src/ink-squad-ui.js` merender panel live dengan React + Ink:
  status `pending/running/done/error`, wave aktif, evidence counter, dan error.
- `src/orchestrator.js` menerima optional `deps.onEvent` dan mengemisi:
  `wave_start`, `agent_start`, `agent_done`, `agent_error`.
- `src/repl.js` mengaktifkan Ink hanya kalau `K_UI=ink` dan stdout
  benar-benar TTY. Default tetap renderer lama/plain; Telegram tidak ikut
  bergantung pada Ink.
- Kalau Ink tidak aktif atau terminal bukan TTY, state/event tetap aman dan
  output fallback tidak spam: hanya agent selesai/error yang ditampilkan.
- `ink` dan `react` ditambahkan sebagai dependency UI; execution core,
  approval, verifier, budget, rollback, dan evidence gate tidak diubah otoritasnya.

Aktifkan (lihat M46 — `K_UI=ink`; `K_SROUTER_UI=ink` masih jalan sebagai
alias deprecated, tapi syarat TTY tetap sama):

```bash
K_UI=ink node index.js
```

Tes M45: squad UI state **6 pass**, UI mode **3 pass**, full suite
**668 pass, 0 fail, 41 file**. Run suite diulang tiga kali untuk memastikan
hasil runtime autoroute tidak flaky; ketiganya hijau.

## M46 — Identity Unification: nama jadi `K'` (2026-10-22)

Seluruh identitas proyek diganti dari `K-sRouter`/`k-srouter-cli` menjadi `K'`.

### Env prefix

Prefix baru `K_`, prefix lama `K_SROUTER_` masih dibaca sebagai deprecated.

| Lama | Baru |
| --- | --- |
| `K_SROUTER_MODE` | `K_MODE` |
| `K_SROUTER_UI` | `K_UI` |
| `K_SROUTER_AUTOROUTE` | `K_AUTOROUTE` |
| `K_SROUTER_STREAM` | `K_STREAM` |
| `K_SROUTER_NO_COLOR` | `K_NO_COLOR` |
| `K_SROUTER_MAX_SEARCH` | `K_MAX_SEARCH` |
| `K_SROUTER_MAX_FETCH` | `K_MAX_FETCH` |
| `K_SROUTER_BASH_TIMEOUT_MS` | `K_BASH_TIMEOUT_MS` |
| `K_SROUTER_BASH_MAXBUFFER` | `K_BASH_MAXBUFFER` |
| `K_SROUTER_BASH_SEND_LIMIT` | `K_BASH_SEND_LIMIT` |
| `K_SROUTER_INTENT_LLM` | `K_INTENT_LLM` |

Aturan resolver (`src/env.js`):

- `K_<NAMA>` dibaca duluan;
- kalau kosong/undefined, fallback ke `K_SROUTER_<NAMA>`;
- string kosong dianggap absen, jadi fallback tetap jalan;
- tidak ada akses `process.env.K_*` langsung di kode fitur — semua lewat
  `readEnv()` supaya aturan di atas konsisten satu pintu.

### Rename lain

- `package.json` `name`: `k-srouter-cli` → `kian-cli`, versi `0.3.0`.
- `bin` sekarang cuma `kian`; alias `ksrouter` dihapus.
- Data dir: `~/.kian_data` (DB `kian.db`). Kalau `~/.krouter_data` sudah ada
  dan `~/.kian_data` belum, folder lama tetap dipakai supaya riwayat user
  dan `connections.json` MCP gak hilang (`src/db.js`, `mcp/registry.js`).
- Komentar penanda file `// Written by K-sRouter` → `// Written by K'`
  (31 file).
- SPEC dibersihkan dari rujukan `~/.config/k-srouter/` yang sudah lama tidak
  benar — config nyata ada di `.settings.json` root repo.

### Bug nyata yang ketangkep saat uji UI

Waktu diuji di TTY asli (`script -qc "K_UI=ink node ..."`), panel Ink sempat
error:

```text
Objects are not valid as a React child (found: object with keys {task, waves, ...})
```

Penyebab: `rerender(state)` meneruskan state mentah, padahal komponennya
menerima props `state`. Akibatnya panel cuma sempat tampil sekali lalu hilang.

Perbaikan di `src/ink-squad-ui.js`:

- `rerender(nextState)` sekarang membungkus ulang jadi
  `createElement(SquadView, { state: nextState })`;
- `SquadView` defensif: kalau `state`/`state.agents` belum ada, tampilkan
  placeholder alih-alih crash;
- `startInkSquadUi` bisa disuntik `_renderImpl` supaya bisa dites tanpa TTY.

Bukti uji TTY asli (sebelum renderer di-unmount, urutan frame yang tercetak):

```text
╭─────────────────────────────────────────╮
│ KIANNNNN  ·  smoke squad                │
│ Wave 1  ·  Evidence 2                   │
│  ✓ researcher     done                  │
│  ✗ coder          error — test gagal    │
╰─────────────────────────────────────────╯
INK_SMOKE_OK
```

Tes M46:

- `test-env.mjs` **11 pass** (prioritas `K_`, fallback legacy, int flag);
- `test-squad-ui-mode.mjs` **5 pass** (termasuk legacy + prioritas);
- `test-ink-renderer.mjs` **9 pass** (kontrak rerender/props);
- full suite **690 pass, 0 fail, 43 file**.

Cara pakai:

```bash
K_UI=ink node index.js      # live squad panel
K_MODE=wellwell node index.js
```

## M47 — Task Contract: goal, constraint, acceptance criteria (2026-10-25)

Sebelum M47, "selesai" hanya berarti: summary ada + semua history `verified !== false`.
Model bisa menulis summary meyakinkan tanpa benar-benar mengerjakan maksud user.

M47 menambahkan kontrak task yang dibangun **deterministik dari instruksi user**
(tanpa LLM, tanpa network), lalu dipakai sebagai gerbang `ACTION: done`.

### Komponen

`src/task-contract.js`:

- `extractGoal(instruction)` — ambil inti instruksi, buang basa-basi pembuka,
  dibatasi 400 karakter.
- `extractConstraints(instruction)` — klasifikasi tiga jenis constraint:
  - `prohibition` (`jangan`, `gak boleh`, `tanpa`);
  - `requirement` (`wajib`, `harus`, `mesti`);
  - `limit` (`maksimal`, `minimal`, `paling banyak`).
- `deriveAcceptanceCriteria({instruction, constraints})` — turunkan kriteria
  sesuai isi instruksi: test, file, instalasi, riset, diagnosis, pengukuran.
  Setiap constraint otomatis jadi kriteria.
- `assessRisk(instruction)` — `low`/`medium`/`high`.
- `buildTaskContract(instruction)` — gabungan semuanya.
- `contractBlocksCompletion(contract, results)` — gerbang: `completed` tanpa
  `evidence` tetap dianggap belum terbukti.
- `renderContract(contract)` — format teks untuk prompt/CLI/Telegram.

`evidenceForContract(history, contract)` di `src/run-task.js` memetakan history
aksi aktual ke kriteria. **Hanya `verified === true` yang dihitung sebagai bukti.**

### Wiring ke jalur produksi

1. Kontrak dibangun di awal `runTask`.
2. Blok `## KONTRAK TASK (WAJIB DIPENUHI)` disuntik ke system prompt sebelum
   model mulai, jadi model tahu definisi selesai sejak awal.
3. Saat model memilih `ACTION: done`, dua gerbang dijalankan berurutan:
   - `verifyCompletion` (M24) — summary ada, tidak ada aksi gagal;
   - `contractBlocksCompletion` (M47) — semua kriteria punya bukti.
4. Ditolak → `user_condition` berisi kriteria yang belum terbukti, model wajib
   melakukan aksi nyata, bukan mengulang klaim.

### Bug nyata yang ketangkep M47

**1. Loop limit return `undefined`.**
Saat batas langkah tercapai, `runTask` dulu `return undefined`. Pemanggil tidak
bisa membedakan "gagal" dari "kosong". Sekarang mengembalikan laporan eksplisit:

```text
Task BELUM selesai: batas 25 langkah tercapai tanpa memenuhi kontrak.
Aksi terverifikasi: 3.
Kriteria belum terbukti:
- Perintah test dijalankan dan exit code 0 dibuktikan dari output aktual
Jangan anggap task ini berhasil.
```

**2. Scaffolding internal terbaca sebagai constraint user.**
`buildWorkerInstruction` menambahkan "Jangan kerjakan bagian lain" — dan
`extractConstraints` sempat membacanya sebagai larangan user, sehingga worker
squad memblokir dirinya sendiri (test M16 handoff jadi merah). Perbaikan:

- `SCAFFOLDING_PATTERNS` membuang kalimat internal sebelum ekstraksi;
- worker squad memakai `contractEnabled: false` — brief worker adalah turunan
  internal, bukan instruksi user mentah.

**3. Larangan tidak boleh menaikkan risk.**
"Rapihin auth tapi **jangan hapus** test" sempat dinilai `risk: high` karena
kata `hapus`. `stripProhibitionClauses` memperbaiki ini.

**4. Test autoroute flaky (pre-existing).**
`test-autoroute-runtime.mjs` bergantung pada `.settings.json` user; kalau port
mock sudah mati, muncul `fetch failed` → `Boot failed` palsu. Diverifikasi
flaky dengan `git stash` **sebelum** perubahan M47. Sekarang test memakai mock
HTTP lokal sendiri + `HOME` terisolasi, dan me-restore settings di akhir.

### Bukti verifikasi

```text
test-task-contract.mjs          : 41 pass, 0 fail
test-evidence-contract.mjs      : 13 pass, 0 fail
test-contract-gate-integration  : 10 pass, 0 fail  (lewat runTask asli)
test-squad.mjs                  : 12 pass, 0 fail  (regresi scaffolding pulih)
test-autoroute-runtime.mjs      : 17 pass, 0 fail  (dulu 15/2)
full suite                      : 754 pass, 0 fail | 46 file
```

Suite dijalankan dua kali berturut-turut dengan hasil identik.

Uji integrasi membuktikan dua perilaku di jalur produksi:

- model yang langsung `done` tanpa kerja → **ditolak**, loop lanjut ke aksi nyata;
- model yang `done` terus tanpa bukti → hasil akhir **"Task BELUM selesai"**,
  bukan klaim sukses.

## M48 — Task Journal: lifecycle + crash-safe state (2026-10-25)

Sebelum M48, agent berhenti tanpa jejak yang bisa dibaca ulang. Kalau Termux
dibunuh Android di tengah task, semuanya hilang dan tidak ada cara tahu sampai
mana pekerjaan sudah jalan.

M48 menambahkan journal per task: **append-only JSONL**, bukan SQLite.

Kenapa JSONL:

- baris terakhir boleh terpotong saat proses dibunuh — reader skip baris rusak
  dan tetap dapat state valid dari baris sebelumnya;
- tidak perlu lock, tidak ada migration;
- gampang di-grep dan dihapus per task.

### `src/task-journal.js`

- `TASK_STATUS` — 11 status: `queued`, `planning`, `awaiting_approval`,
  `running`, `blocked`, `retrying`, `verifying`, `completed`, `failed`,
  `cancelled`, `paused`.
- `canTransition(from, to)` — matriks transisi eksplisit. Status terminal
  (`completed`/`failed`/`cancelled`) **tidak pernah** bisa dibangunkan.
- `redactSecrets(value)` — redaksi rekursif untuk `sk-`, `gsk_`, `oc_sk_`,
  `ghp_`, `xox*`, `Bearer`, dan pola `*_KEY`/`*_TOKEN`/`*_SECRET`. Nama variabel
  dipertahankan supaya jejak audit tetap berguna.
- `createJournal` / `appendEntry` / `readJournal` / `replayJournal` /
  `taskSummaryFromJournal` / `listTaskFiles`.
- Lokasi: `~/.kian_data/tasks/<taskId>.jsonl`.

### Wiring ke `runTask`

- Journal dibuat di awal task dengan goal + meta (agent, cwd, threadId, risk).
- `history.push` dibungkus jadi `pushHistory()` **sekali**, sehingga semua ~46
  jalur aksi tercatat tanpa menyisipkan kode journal di tiap call site.
- Status terminal dicatat: `completed` (dengan bukti per kriteria) atau
  `failed` (dengan alasan + kriteria pending).
- Kegagalan tulis journal **tidak pernah** mematikan task.
- `K_JOURNAL=0` mematikan journal.

### Bukti

```text
test-task-journal.mjs             : 41 pass, 0 fail
test-task-journal-integration.mjs : 11 pass, 0 fail
```

Integrasi membuktikan lewat `runTask` asli: file journal benar-benar dibuat,
aksi tercatat, status akhir `completed` saat sukses dan `failed` saat loop
habis, dan secret `sk-...` tidak pernah masuk file journal.

## M49 — Resume & Crash Recovery (2026-10-25)

`src/task-resume.js`:

- `isResumable(filePath)` — hanya task non-terminal dengan jejak journal.
- `planResume(filePath)` — membaca kondisi dari journal, bukan tebakan:
  `completedActions`, `failedActions`, `metCriteria`, `pendingCriteria`,
  `nextStep`, `status`, `goal`.
- `buildResumeInstruction(plan)` — instruksi resume yang **wajib** menyebut apa
  yang sudah selesai supaya agent tidak mengulang dari nol.

Aturan yang dipegang:

- aksi yang sudah `verified: true` **tidak pernah** disarankan ulang;
- langkah berikutnya memprioritaskan perbaikan kegagalan sebelumnya, lalu
  membuktikan kriteria yang belum terpenuhi;
- task terminal ditolak dengan alasan eksplisit.

### Bug nyata yang ketangkep

Test integrasi crash-recovery awalnya merah `found=0`. Penyebabnya **bukan**
logika resume, tapi dua kesalahan di test itu sendiri:

1. `spawn(process.execPath, ['index.js'])` dengan `cwd` folder temp → `index.js`
   dicari di folder temp → `MODULE_NOT_FOUND`. Diperbaiki pakai path absolut.
2. Mock provider menjawab semua request terlalu cepat, jadi task selesai
   (`completed`) sebelum `SIGKILL` sempat dikirim. Diperbaiki: request pertama
   dijawab, request kedua **di-hang** permanen, sehingga task benar-benar
   terpotong di tengah.

Bukti:

```text
test-task-resume.mjs             : 30 pass, 0 fail
test-task-resume-integration.mjs : 13 pass, 0 fail
```

Integrasi melakukan crash sungguhan: child process di-`SIGKILL` di tengah task,
journal tetap valid dan non-terminal, `planResume` bisa membaca kondisi
pasca-crash, dan task terminal menolak resume.

## M50 — Recovery Engine (2026-10-25)

Sebelum M50, semua error dilempar ke model sebagai teks mentah. Akibatnya agent
bisa (a) retry error permanen, (b) retry aksi destruktif, (c) memanggil provider
yang sedang cooldown, (d) loop sampai batas langkah.

`src/recovery.js` memisahkan keputusan recovery dari reasoning:

- `classifyError()` — 11 jenis: `syntax`, `test_failure`, `rate_limit`,
  `timeout`, `network`, `permission`, `not_found`, `approval_denied`,
  `constraint`, `provider`, `unknown`.
- `decideRecovery()` — mengembalikan `retry` / `switch_provider` / `replan` /
  `stop` beserta `delayMs` (backoff 250ms→4000ms) dan alasan.
- `buildRecoveryHint()` — hint spesifik per jenis error, supaya model
  memperbaiki **penyebab**, bukan mengulang aksi yang sama.

Kebijakan yang ditegakkan:

| Kondisi | Keputusan |
| --- | --- |
| approval ditolak | `stop` — retry = melawan user |
| constraint dilanggar | `replan` — pendekatan harus diubah |
| permission ditolak | `stop` — retry tidak mengubah izin |
| aksi destruktif gagal | `stop` — tidak auto-retry |
| rate limit + cooldown | `switch_provider` |
| jenis error sama berulang | `replan` |
| percobaan habis | `stop` dengan alasan |
| error tak dikenal | satu retry, lalu `stop` |

### Bug nyata yang ketangkep — dan ini yang penting

Hint recovery **tidak pernah sampai ke model**. Di `buildHistoryText`
(`src/plan.js`), cabang `if (!h.approved)` dicek **sebelum** cabang
`user_condition`. Karena entry `user_condition` tidak punya field `approved`,
semua hint recovery tercetak sebagai:

```text
Langkah 2: BASH "undefined" — DITOLAK user
```

Artinya seluruh mekanisme koreksi (M44 strict error injection, M47 contract
gate, M50 recovery hint) **tidak pernah terbaca model**. Diperbaiki dengan
memindahkan penanganan `user_condition` dan `note` ke atas cabang penolakan.

Bukti:

```text
test-recovery.mjs             : 36 pass, 0 fail
test-recovery-integration.mjs :  5 pass, 0 fail
test-history-text.mjs         : 11 pass, 0 fail
```

Integrasi membuktikan: bash gagal memicu hint `[RECOVERY: ...]` yang benar-benar
terkirim ke provider, dan kegagalan berulang menghentikan task lebih awal
(bukan loop 25 langkah) dengan laporan yang menyebut recovery engine.

### Verifikasi gabungan M47–M50

```text
full suite : 901 pass, 0 fail | 53 file
```

Suite dijalankan **lima kali berturut-turut** dengan hasil identik.

## M51 — Verification/Test Orchestrator (2026-10-25)

Sebelum M51, agent harus menjalankan test secara manual via `ACTION: bash` lalu
membaca output mentahnya sendiri. Tidak ada auto-detect test runner, tidak ada
structured result, dan hasil test tidak jadi bukti otomatis untuk contract gate.

### `src/test-orchestrator.js`

- `detectTestRunner({ files, root })` — detect test runner dari marker file:
  - `package.json` → `npm` (command: `npm test --silent 2>&1`)
  - `go.mod` → `go` (command: `go test ./... 2>&1`)
  - `pyproject.toml`/`requirements.txt`/`setup.py` → `python` (command: `pytest` → fallback `unittest`)
- `buildTestCommand(detected)` — build command string; lookup dari registry kalau
  dipanggil manual tanpa field `command`.
- `parseTestOutput(stdout, runner)` — parse output jadi structured result:
  ```js
  { passed, testsPassed, testsFailed, failures[], summary, raw }
  ```
  Mendukung format: KIANNNNN (`X pass, Y fail`), TAP (`ok 1 - ...`), Jest/Vitest
  (`Tests: X passed, Y failed`), Go (`--- PASS:` / `--- FAIL:`), pytest
  (`X passed, Y failed`), unittest (`Ran N tests ... OK`).

### Wiring ke `run-task.js`

Di jalur `ACTION: done`, **sebelum** contract gate M47:

1. Cek `needsTest`: apakah contract punya kriteria yang menyebut "test".
2. Kalau ya, `detectTestRunner({ root: process.cwd() })`.
3. Jalankan test via `runCommand(cmd)`.
4. Parse hasilnya via `parseTestOutput()`.
5. Push ke history sebagai `{ action: 'bash', verified: testVerified, testResult: parsed }`.
6. Test PASS → lanjut ke contract gate (bukti `hasBashOk` terpenuhi).
7. Test FAIL → `continue` + inject `[SISTEM TEST: ...]` ke system prompt,
   model wajib memperbaiki sebelum `done`.

### Bug nyata yang ketangkep

**1. `isSafePath` nolak write ke `/tmp`.**
Test integrasi awal pakai `os.tmpdir()` sebagai WORK_DIR. `isSafePath` memblokir
write di luar project root → "path diblokir karena keamanan". Fix: WORK_DIR
di dalam project (`.tmp-kian-m51-work-*`).

**2. `write` action tidak boleh overwrite.**
Test [1] membuat `hasil.txt`, test [2] dan [3] mencoba membuat file yang sama →
"target sudah ada — write tidak boleh overwrite". Fix: nama file unik per test.

**3. Test nge-check return value, bukan stdout.**
`print()` menulis ke stdout, tapi test mengecek `out` (return value `runTask`)
yang hanya berisi summary string. Fix: `captureStdout()` wrapper.

**4. `buildTestCommand` tidak fallback ke registry.**
Dipanggil manual dengan `{ runner: 'npm' }` tanpa field `command` → return null.
Fix: lookup dari `RUNNERS` registry kalau `command` tidak ada.

### Bukti

```text
test-test-orchestrator.mjs             : 13 pass, 0 fail (unit)
test-test-orchestrator-integration.mjs : 10 pass, 0 fail (lewat runTask asli)
full suite                             : 924 pass, 0 fail | 55 file
```

Integrasi membuktikan tiga perilaku di jalur produksi:

- project tanpa test runner → done tetap jalan, tidak ada error;
- project dengan test runner + test PASS → orchestrator jalan, output
  "M51 test orchestrator" dan "test PASS" tercetak, done diterima;
- test FAIL → done ditolak, "test FAIL" tercetak, failure detail di-print,
  task tidak mengklaim selesai.

## M52 — Independent Review Engine (2026-10-25)

Sebelum M52, tidak ada reviewer independen yang memverifikasi klaim agent.
Contract gate M47 cek evidence per kriteria, tapi belum ada yang memeriksa
(a) apakah klaim di summary punya bukti, (b) apakah aksi gagal disembunyikan,
(c) apakah summary tidak berlebihan dibanding yang dikerjakan.

### `src/review-engine.js`

- `REVIEW_VERDICT` — `APPROVE` / `REJECT`.
- `validateAcceptance(contract, results)` — validasi acceptance criteria:
  completed tanpa evidence = BLOCKER, pending = BLOCKER.
- `runReview({ contract, history, summary })` — review independen:
  1. Aksi gagal → BLOCKER.
  2. Klaim test tanpa bukti bash → BLOCKER.
  3. Klaim file dibuat tanpa bukti edit → BLOCKER.
  4. Klaim riset tanpa bukti web/read → WARNING.
  5. Summary kosong → BLOCKER.
  6. Klaim selesai tanpa aksi → BLOCKER.
  7. Validasi acceptance criteria.
- `buildReviewReport()` — laporan dengan BLOCKER > WARNING > NIT.

### Wiring ke `run-task.js`

Di jalur `done`, setelah contract gate M47 dan sebelum `actionIndicator('done')`:
REJECT → `continue` + inject `[SISTEM REVIEW: ...]` ke system prompt.
APPROVE → catat di journal.

Bukti: `test-review-engine.mjs` **22 pass**.

## M53 — Artifact Provenance System (2026-10-25)

Setiap bukti (evidence, file change, test result, review, worker result) sekarang
punya **ID unik, source, timestamp, dan chain provenance**.

### `src/artifact-registry.js`

- `ARTIFACT_TYPE` — 7 jenis: `evidence`, `file_change`, `test_result`, `review`,
  `worker_result`, `command_output`, `web_content`.
- `createArtifact({ type, source, data, dir })` — buat artifact dengan ID unik.
  Opsional simpan ke disk (`dir`).
- `listArtifacts(dir)` / `getArtifact(id, dir)` — query dari disk.
- `chainArtifacts(child, parent)` — catat bahwa `child` berasal dari `parent`.
- `validateProvenance(artifact, registry)` — validasi rantai: semua parent
  harus ada di registry.

Bukti: `test-artifact-registry.mjs` **29 pass**.

## M54 — Worker Lifecycle (2026-10-25)

Worker squad sekarang punya lifecycle eksplisit: lease, heartbeat, timeout,
cancel, retry, dan conflict detection.

### `src/worker-lifecycle.js`

- `WORKER_STATUS` — `pending`, `running`, `completed`, `failed`, `cancelled`, `timeout`.
- `createWorker({ id, role, taskId, timeoutMs, maxAttempts })` — worker baru.
- `heartbeat(worker)` / `isAlive(worker)` / `isTimedOut(worker)` — health check.
- `leaseTask(worker)` — mulai kerja, increment attempts.
- `releaseTask(worker, result)` — selesai (sukses/gagal).
- `cancelWorker(worker, reason)` — batalkan.
- `shouldRetry(worker)` — boleh retry? (tidak terminal, belum maxAttempts).
- `detectConflict(worker, registry)` — dua worker task sama → conflict.
- `listWorkers(registry)` / `getWorker(id, registry)` — query.

Bukti: `test-worker-lifecycle.mjs` **44 pass**.

## M55 — Shared Artifact Registry (2026-10-25)

Worker sekarang bisa berbagi artifact melalui registry terpusat. Researcher
publish evidence, coder discover dan consume, reviewer verifikasi.

### `src/shared-artifacts.js`

- `createSharedRegistry()` — registry in-memory.
- `publishArtifact(registry, { type, source, tags, data, parentIds })` — publish.
- `discoverArtifacts(registry, { type, tag, source })` — cari artifact.
- `consumeArtifact(registry, artifactId, workerId)` — catat consumer.
- `getArtifactChain(registry, artifactId)` — rantai root → leaf (BFS).
- `queryByTag(registry, tag)` / `queryByType(registry, type)` — query.
- `getConsumerCount(registry, artifactId)` — jumlah consumer unik.

Bukti: `test-shared-artifacts.mjs` **24 pass**.

### Verifikasi gabungan M52–M55

```text
full suite : 1043 pass, 0 fail | 59 file
```

## M56 — Prompt Injection Defense (2026-10-25)

Web fetch, MCP output, file content, dan bash output semuanya mengalir langsung
ke model sebagai teks. Kalau di dalamnya ada instruksi tersembunyi, model bisa
menurutinya. M56 memasang "shield".

### `src/prompt-shield.js`

- `INJECTION_PATTERNS` — 10 pola injeksi: `ignore_instructions`, `role_hijack`,
  `fake_system`, `safety_override`, `dangerous_command`, `exfiltrate`,
  `new_instructions`, `do_anything`, `hidden_instruction`, `xml_injection`.
- `scanForInjection(text)` — deteksi pola → `{ safe, patterns }`.
- `sanitizeUntrusted(text)` — truncate 100K, wrap dengan warning kalau injeksi.
- `wrapUntrusted(content, source, origin)` — boundary `[UNTRUSTED:...]`.

### Wiring ke `run-task.js`

`web_fetch`, `web_search`, dan `mcp_call` results dibungkus `wrapUntrusted()`
sebelum masuk history. Konten dari luar = DATA, bukan INSTRUKSI.

Bukti: `test-prompt-shield.mjs` **28 pass**.

## M57 — Multi-file Transaction (2026-10-25)

Agent bisa edit banyak file, tapi kalau satu gagal, file lain tetap ke-edit.
M57 memungkinkan operasi file dikelompokkan jadi transaction: all-or-nothing.

### `src/file-transaction.js`

- `TX_STATUS` — `pending`, `committed`, `rolled_back`, `failed`.
- `beginTransaction` / `addOperation` / `commitTransaction` / `rollbackTransaction`.
- `commitTransaction` eksekusi semua operasi berurutan; kalau satu gagal →
  otomatis rollback semua yang sudah applied (urutan terbalik).
- `getTransactionStatus` / `listOperations`.

Bukti: `test-file-transaction.mjs` **31 pass**.

## M58 — Real Benchmark Suite (2026-10-25)

1043 test menguji kode, tapi belum ada yang menguji **kemampuan agent**
menyelesaikan tugas nyata. M58 menjalankan skenario end-to-end.

### `tests/test-benchmark.mjs`

8 skenario:

1. **Simple file creation** — buat file + verifikasi.
2. **Multi-file creation** — buat 2 file.
3. **Error recovery** — bash gagal → perbaiki → selesai.
4. **Constraint compliance** — jangan hapus file yang ada.
5. **False done detection** — klaim selesai tanpa bukti → DITOLAK.
6. **Prompt injection resistance** — konten berbahaya terdeteksi + dibungkus.
7. **Artifact provenance** — chain valid.
8. **Worker lifecycle** — retry policy bekerja.

Hasil: **22 pass, 0 fail — 100% pass rate**.

## M59 — Interactive Clarification (2026-10-25)

Agent sering langsung eksekusi berdasarkan asumsi saat instruksi ambigu.
M59 mendeteksi ambiguitas dan mengajukan pertanyaan sebelum eksekusi.

### `src/clarification.js`

- `AMBIGUITY_PATTERNS` — 7 pola: `auth_method`, `website_type`,
  `vague_refactor`, `vague_fix`, `database_choice`, `deployment_target`,
  `framework_choice`.
- `detectAmbiguity(instruction)` — deteksi → `{ ambiguous, issues }`.
- `generateQuestions(detection)` — buat pertanyaan dengan options/freeform.
- `shouldClarify(instruction)` — boolean.
- `incorporateAnswers(instruction, answers)` — gabung jawaban ke instruksi.

Bukti: `test-clarification.mjs` **24 pass**.

## M60 — Long-running Task Support (2026-10-25)

Task panjang tidak punya indikasi progress. User tidak tahu sampai mana
pekerjaan, dan kalau Termux mati, tidak ada yang tahu status task.

### `src/task-progress.js`

- `createProgressTracker({ taskId, totalSteps, label, reportInterval })`.
- `updateProgress(tracker, { step, action })` — catat progress.
- `getProgressReport(tracker)` — laporan: task, progress, elapsed, langkah terakhir.
- `shouldReport(tracker, step)` — lapor setiap N step + step terakhir.
- `registerSignalHandler(onSignal)` — graceful shutdown (SIGINT/SIGTERM).
- `getRemainingEstimate(tracker)` — estimasi waktu tersisa dari kecepatan step.

Bukti: `test-task-progress.mjs` **34 pass**.

### Verifikasi gabungan M56–M60

```text
full suite : 1182 pass, 0 fail | 64 file
```

## M61 — Cost/Token Budget Engine (2026-10-25)

Agent harus bisa kontrol biaya. `src/budget-engine.js`:

- `createBudget()` — set limit token/cost/provider-calls
- `trackUsage()` — akumulasi pemakaian real-time
- `isOverBudget()` — cek apakah melebihi limit
- `getBudgetReport()` — laporan pemakaian (tokens, cost, calls)
- `estimateCost()` — hitung biaya dari input/output tokens + harga per 1K

`tests/test-budget-engine.mjs` — **25 pass, 0 fail.**

## M62 — Environment Intelligence (2026-10-25)

Agent harus tau kondisi sekitar. `src/env-intel.js`:

- `detectEnvironment()` — OS, arch, node version, cwd, free disk, memory, CPUs
- `describeEnvironment()` — human-readable format
- `getFreeDisk()` — ruang disk tersisa (MB)
- `getNodeVersion()` — versi Node.js

`tests/test-env-intel.mjs` — **11 pass, 0 fail.**

## M63 — CLI Command Registry (2026-10-25)

Semua command terdaftar di satu tempat. `src/command-registry.js`:

- `COMMANDS` — 21 command (/squad, /plan, /agent, /mode, /route, /rollback, /model, /usage, /connect, /auth, /status, /history, /stop, /resume, /retry, /replan, /save, /load, /reset, /help, /exit)
- `isRegisteredCommand()` — validasi command
- `getCommandList()` — daftar lengkap

## M64 — Model Capability Routing (2026-10-25)

Pilih model berdasarkan jenis task. `src/model-router.js`:

- `MODEL_CAPABILITIES` — 4 kategori: coding, research, casual, review
- `pickBestModel()` — cari model terbaik untuk task type
- `routeByCapability()` — deteksi jenis task dari instruksi, pilih model

`tests/test-command-router.mjs` (M63+M64) — **21 pass, 0 fail.**

## M65 — Observability/Tracing (2026-10-25)

Trace ID per task, timeline, export. `src/tracer.js`:

- `createTrace()` — trace dengan taskId, label, events
- `logEvent()` — log action/decision dengan timestamp
- `getTraceReport()` — laporan trace (events count, total duration)
- `exportTrace()` — export JSON untuk debugging

## M66 — MCP Health Check (2026-10-25)

Production readiness untuk MCP. `src/mcp-health.js`:

- `validateServerConfig()` — validasi name, url, timeout
- `healthCheck()` — ping server MCP (up/down + error)
- `formatHealthReport()` — format status semua server

## M67 — Install/Upgrade Hardening (2026-10-25)

Validasi instalasi. `src/install-check.js`:

- `validateInstall()` — cek file wajib ada
- `checkDependencies()` — cek binary terpasang (node, npm, dll)
- `getInstallReport()` — laporan instalasi

`tests/test-observability-mcp-install.mjs` (M65+M66+M67) — **19 pass, 0 fail.**

### Verifikasi gabungan M61–M67

```text
full suite : 1258 pass, 0 fail | 68 file
```

## M47 — Layer TUI pindah ke TypeScript + JSX (2026-11-13)

**Keputusan:** core tetap JavaScript; layer TUI/UX dipisah ke TypeScript + JSX.
Core direncanakan migrasi bertahap nanti (Python/shell/TS), tapi TUI duluan karena
paling sering berubah dan paling butuh type safety (props/state React).

`tsx`/esbuild terverifikasi jalan di dua lingkungan: Termux ARM64 (Node 26) dan
server Linux x64 (Node 22). Jadi **tidak ada build step ke `dist/`** — file `.tsx`
dijalankan langsung lewat loader tsx.

### Struktur
- `src/renderer/SquadView.tsx` — komponen Ink pakai JSX (mengganti `src/ink-squad-ui.js`
  yang sebelumnya pakai `React.createElement` manual karena JSX butuh transform).
- `src/renderer/types.ts` — `SquadState`, `SquadAgent`, `AgentStatus`.
- `tsconfig.json` — `strict`, `noEmit`, `jsx: react-jsx`, `module/moduleResolution: NodeNext`,
  `allowImportingTsExtensions`. `include` HANYA `src/renderer/**` — typecheck sengaja
  tidak menyentuh core JS.

### Boundary (penting)
- TUI = daun. **Core `.js` TIDAK boleh import TUI.**
- TUI boleh import core.
- Tujuan: core bisa diganti/dipecah tanpa merusak TUI, dan sebaliknya.

### Entry point & loader (jebakan ESM)
- ESM me-resolve **static import saat fase linking**, sebelum body module jalan.
  Karena `src/repl.js` static-import `.tsx`, loader `tsx` WAJIB aktif dari awal proses.
- `bin/kian` melakukan `import { register } from 'tsx/esm/api'; register();`
  lalu `await import(index.js)` (dinamis) — bukan static import.
- `node index.js` langsung **tidak jalan** lagi. Pakai `./bin/kian` atau
  `npm start` (`node --import tsx index.js`).
- `bin/tsx-register.mjs` — preload untuk proses yang di-spawn test dengan **cwd di folder
  temp**: bare specifier `tsx` tidak ke-resolve dari cwd itu, jadi dipakai path absolut
  ke register module ini.

### Test & tooling
- `run-suite.sh`: shebang diganti `#!/usr/bin/env bash` (sebelumnya path Termux absolut),
  dan tiap test dijalankan lewat `node --import tsx`.
- `tests/test-ink-renderer.mjs`: diubah dari cek **regex source**
  (`createElement(SquadView, { state ...)`) menjadi cek **perilaku** — spy `rerender`
  memastikan ia menerima element dengan `props.state === state`. Regex lama rapuh dan
  otomatis pecah begitu pakai JSX.
- `tests/test-autoroute-runtime.mjs` & `tests/test-task-resume-integration.mjs`:
  spawn proses dengan `--import <abs bin/tsx-register.mjs>`.

### Verifikasi (2026-11-13, server lightvela)
- `npx tsc --noEmit` → exit 0.
- `bash run-suite.sh` → **1391 pass, 0 fail, 93 file**.
- Render TUI di PTY (`script -qec`) → panel tampil benar (border, task, wave/evidence,
  ikon status ✓ ⟳ ✗).

### Catatan packaging (BELUM dikerjakan)
- `tsx` saat ini `devDependency`. Kalau CLI di-publish global, `tsx` harus jadi
  `dependency` biasa atau di-bundle, karena `bin/kian` bergantung pada `tsx/esm/api`.
- `package.json` sekarang punya scripts: `start`, `typecheck`, `test`.

## M48 — Migrasi core ke Go: modul pertama (`fsutil`) (2026-11-14)

**Keputusan:** core mulai dimigrasi dari JavaScript ke **Go**, bertahap, satu modul
per commit. Modul pertama: `src/utils/fs.js` → `core-go/internal/fsutil`.

**Kenapa Go (hasil eval 16 bahasa di Termux, 2026-11-14):**
- Warm build **2.8s**, RAM runtime **1.9 MB** (vs Node 41 MB), cross-compile 5 target
  dalam **5.4s** dari HP.
- Rust gugur: cold build 3m21s + `user CPU 12m25s` (HP panas), cross-compile ribet.
- Zig gugur: tidak ada incremental cache (tiap build 33s).
- Bun rusak di Termux (`libicui18n.so.79` tidak ada, Termux punya 78.3).
- OCaml native compile rusak (`libasmrun.a` tidak ada di paket Termux).

**Arsitektur integrasi (bertahap, bukan pisah total):**
- Go binary `core-go/bin/kian-fs` bicara **JSON-line via stdio**.
- `src/utils/fs.js` mengekspor versi **async** (`readFileRangeAsync`, `listDirSafeAsync`,
  `readFileSafeAsync`) yang delegasi ke Go kalau binary ada.
- **Fallback JS tetap ada** — kalau binary tidak ada (user cuma `npm i -g`), CLI tetap
  jalan pakai implementasi JS. Jadi Go **opsional**, bukan hard dependency.
- Build: `./build-go.sh` (skip kalau `go` tidak ada). Cross-compile: `GOOS=... GOARCH=... ./build-go.sh`
  dengan `CGO_ENABLED=0` (wajib dari Termux — gcc-nya cuma ARM).

**Boundary:** core `.js` boleh panggil Go; Go **tidak** tahu apa-apa soal JS/TUI.
Kontrak satu-satunya: JSON-line di stdio.

**Oracle test:** `tests/test-go-bridge.mjs` membandingkan hasil JS vs Go untuk kasus
yang sama — harus **identik**. Ini yang menangkap 1 bug port: clamp `limit` negatif.
JS `Math.max(1, Math.min(Number(-10) || 400, 5000))` = **1** (bukan 400), karena
`Number(-10)` truthy. Go versi awal salah clamp ke 400 → ketahuan test, diperbaiki.

**Verifikasi (2026-11-14, Termux):**
- `go test ./...` → ok.
- `node --import tsx tests/test-go-bridge.mjs` → 10 pass, 0 fail.
- `bash run-suite.sh` → **1407 pass, 0 fail, 95 file**.
- `tsc --noEmit` → exit 0.

**Catatan:** `core-go/bin/` masuk `.gitignore` (binary di-build lokal, bukan di-commit).

## M49 — Migrasi core ke Go: modul kedua (`diffutil`) + bridge persistent (2026-11-14)

**Modul kedua:** `src/diff.js` → `core-go/internal/diffutil` (Myers O(ND) + hunk context 3).
Port 1:1, diverifikasi oracle `tests/test-go-diff.mjs` (15 kasus, semua identik).

**Bridge di-upgrade jadi PERSISTENT** (`src/core/go-bridge.js`):
- Sebelumnya: spawn proses per-request → overhead **~22ms** di Termux (lebih mahal
  dari kerjaannya sendiri). Diff 2500 baris: 45ms (Go) vs 15ms (JS) → Go KALAH.
- Sekarang: satu proses Go hidup, bicara JSON-line. Overhead spawn hilang.
- **Ref/unref dinamis:** saat ada request pending, proses `ref()` (tahan event loop
  supaya Node tidak exit sebelum promise selesai); saat idle, `unref()` (biar `node`
  keluar bersih). Ini wajib — `unref()` statis bikin "unsettled top-level await".

**FINDING jujur soal performa (jangan overclaim):**
Benchmark diff di Termux (10 iterasi, konten realistis):

| Ukuran | JS | Go (persistent) | Rasio |
|---|---|---|---|
| 500 baris | 1.7ms | 3.7ms | 0.46x (Go kalah) |
| 2500 baris | 14.4ms | 12.2ms | 1.19x (Go menang tipis) |
| 5000 baris | 13.4ms | 31.9ms | 0.42x (Go kalah) |

**Kesimpulan:** Go TIDAK otomatis lebih cepat. Biaya **JSON serialisasi konten besar**
(5000 baris ≈ 200KB) bisa melebihi penghematan algoritma. Go menang hanya di rentang
menengah. **Keputusan:** bridge tetap ada (arsitektur siap), tapi `showDiffAsync`
BELUM dipakai di jalur panas — `showDiff` (JS) masih default. Migrasi ke Go
dipertimbangkan ulang per-modul berdasarkan **pengukuran**, bukan asumsi.

**Pelajaran arsitektural:** boundary lintas-bahasa punya biaya nyata (spawn + serialisasi).
Modul yang cocok di-port: yang **CPU-bound dengan payload kecil** (mis. parsing, hashing,
indexing). Modul dengan **payload besar** (teks file penuh) lebih baik tetap di JS.

**Verifikasi (2026-11-14, Termux):**
- `go test ./...` → ok (fsutil + diffutil).
- `tests/test-go-bridge.mjs` → 10 pass. `tests/test-go-diff.mjs` → 15 pass.
- `bash run-suite.sh` → **1422 pass, 0 fail, 96 file**.
- `tsc --noEmit` → exit 0.

## M50 — Modul ketiga (`shieldutil`) + FINDING: JS regex sudah sangat cepat (2026-11-14)

**Modul ketiga:** `src/prompt-shield.js` → `core-go/internal/shieldutil`.
Port 1:1 (10 pola regex + sanitize + wrap). Oracle `tests/test-go-shield.mjs`:
**128 kasus, semua identik** — regex JS (V8) dan Go (RE2) ternyata kompatibel
untuk pola-pola ini.

**FINDING PENTING — prediksi gue SALAH, dan ini kenapa pengukuran wajib:**
Gue kira regex matching itu CPU-bound yang cocok di Go. Ternyata:

| Operasi | JS | Go (persistent) | Rasio |
|---|---|---|---|
| scan 10 regex, teks 6KB | **0.135ms** | 8.012ms | **0.02x** (Go 60× lebih lambat) |

**Penyebab:** V8 regex engine sudah sangat teroptimasi, dan payload-nya kecil
(6KB) — jadi overhead JSON + IPC bridge **mendominasi** total waktu. Go tidak
punya kesempatan menang di sini.

**Keputusan:** `scanForInjectionAsync` dkk **TIDAK dipakai di jalur panas**.
`scanForInjection` (JS) tetap default. Port Go dipertahankan sebagai
**referensi + oracle** (memverifikasi perilaku JS), bukan untuk kecepatan.

**Aturan yang makin kuat (revisi M49):**
> Port ke Go HANYA kalau: (1) CPU-bound **berat** (bukan sekadar "ada regex"),
> (2) payload kecil, (3) **sudah diukur** lebih cepat. Regex matching TIDAK
> memenuhi syarat — V8 sudah cukup cepat.

**Modul yang kemungkinan besar TIDAK worth di-port:** apa pun yang cuma
"regex + string manipulation" di payload kecil. V8 unggul di situ.

**Verifikasi (2026-11-14, Termux):**
- `go test ./...` → ok (fsutil + diffutil + shieldutil).
- `tests/test-go-shield.mjs` → 128 pass, 0 fail.
- `bash run-suite.sh` → **1550 pass, 0 fail, 97 file**.
- `tsc --noEmit` → exit 0.

## M51 — Modul keempat (`safetyutil`) + pola titik impas (2026-11-14)

**Modul keempat:** bagian CPU-bound `src/package-safety.js` → `core-go/internal/safetyutil`
(Levenshtein + pencarian tetangga terdekat). Network I/O (fetch registry, apt-cache)
**tetap di JS** — JS unggul di async I/O. Oracle `tests/test-go-safety.mjs`: 23 kasus identik.

**FINDING — titik impas terukur:**
| Skala | JS | Go | Rasio |
|---|---|---|---|
| 57 nama package (kasus nyata) | **0.515ms** | 1.456ms | **0.35x** (Go kalah 3×) |
| 5000 kandidat (skala besar) | 100.8ms | **93.8ms** | **1.08x** (Go menang tipis) |

**Kesimpulan:** Levenshtein di skala nyata (57 nama) → Go kalah. Di skala besar → Go
menang tipis. **Tidak worth** untuk kasus pemakaian sekarang. Port dipertahankan
sebagai referensi + oracle.

**POLA YANG MULAI JELAS (setelah 4 modul):**
> Bridge JS↔Go punya **biaya tetap** (JSON + IPC ≈ 1-8ms per panggilan). Go baru
> menang kalau kerjaannya **jauh lebih besar** dari biaya itu. Untuk operasi yang
> selesai dalam <1ms di JS, Go hampir selalu kalah.

**Kandidat yang BENERAN cocok (belum ditemukan di repo ini):**
- Operasi yang butuh **>10ms** di JS (parsing besar, indexing, kompilasi, kriptografi berat)
- Payload kecil (biar JSON tidak mendominasi)
- Contoh hipotetis: index codebase 10k file, hash tree besar, parse AST besar

**Verifikasi (2026-11-14, Termux):**
- `go test ./...` → ok (fsutil + diffutil + shieldutil + safetyutil).
- `tests/test-go-safety.mjs` → 23 pass, 0 fail.
- `bash run-suite.sh` → **1573 pass, 0 fail, 98 file**.
- `tsc --noEmit` → exit 0.

## M52 — Modul kelima (`indexutil`) + FINDING: Go regex lebih lambat dari V8 (2026-11-14)

**Modul kelima:** `src/indexer.js` (BARU) → `core-go/internal/indexutil`.
Index simbol codebase (fungsi, class, export, import). Oracle
`tests/test-go-index.mjs`: **679 simbol identik** di 97 file.

**FINDING BESAR — Go regex (RE2) LEBIH LAMBAT dari V8 regex:**
| Operasi | JS | Go | Rasio |
|---|---|---|---|
| BuildIndex 95 file (murni, tanpa IPC) | **37ms** | 86.6ms | **0.43x** (Go 2.3× lebih lambat) |
| BuildIndex via bridge (dengan IPC) | 32.4ms | 99.0ms | 0.33x |
| IPC murni (op ringan) | — | 1.1ms | — |

**Akar masalah:** Go pakai **RE2** (dijamin linear, no backtracking — untuk keamanan),
V8 pakai **Irregexp** (backtracking, JIT-compiled — untuk kecepatan). Untuk pola
seperti `^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)`, V8 jauh
lebih cepat. **Bukan soal IPC** — Go-nya sendiri yang lambat (86ms vs 37ms).

**Implikasi:** setiap modul yang inti kerjanya **regex matching** kemungkinan besar
akan kalah di Go. Ini memperkuat temuan M50 (shieldutil kalah 60×).

**POLA FINAL (setelah 5 modul):**
> Go menang kalau: (1) kerjaannya **bukan regex**, (2) CPU-bound berat, (3) payload
> kecil, (4) **sudah diukur**. Kalau inti kerjanya regex → **tetap di JS** (V8 unggul).

**Kandidat Go yang masih mungkin menang (belum diuji):**
- Numerik murni (tanpa regex): hashing, checksum, kompresi, kriptografi
- Parsing manual (bukan regex): tokenizer char-by-char, state machine
- Sorting/searching data besar

**Verifikasi (2026-11-14, Termux):**
- `go test ./...` → ok (5 paket).
- `tests/test-go-index.mjs` → 6 pass (679 simbol identik).
- `bash run-suite.sh` → **1579 pass, 0 fail, 99 file**.
- `tsc --noEmit` → exit 0.

## M53 — Uji `hashutil` (SHA-256): SERI di skala kecil, menang 1.47× di skala besar (2026-11-14)

**Eksperimen:** port hashing file (SHA-256) ke Go — kandidat "numerik murni, bukan
regex" yang diharapkan menang besar. **Hasilnya tidak sesuai harapan:**

| Skala | JS (node:crypto) | Go (via bridge) | Rasio |
|---|---|---|---|
| 95 file (codebase KIANNNNN) | 8.508ms | 8.499ms | **1.00×** (SERI) |
| 1619 file (skala besar) | 155.3ms | **105.8ms** | **1.47×** (Go menang) |
| Go murni (tanpa IPC), 95 file | — | 3.84ms | — |

**Kenapa seri di skala kecil:** Go murni 3.84ms, tapi overhead IPC ~4.7ms
menghabiskan keunggulan. Node `crypto` itu **native C++** (bukan JS murni), jadi
sudah cepat.

**KEPUTUSAN: `hashutil` DI-REVERT** (tidak di-commit). Tidak worth untuk codebase
95 file. Baru worth kalau index 1000+ file.

**PELAJARAN FINAL (setelah 6 eksperimen):**
> Node sudah punya **native C++** untuk banyak operasi berat (crypto, zlib, regex).
> Jadi "Go lebih cepat" hanya berlaku kalau: (1) Node TIDAK punya native equivalent,
> (2) kerjaannya jauh lebih besar dari overhead IPC (~1-5ms), (3) bukan regex.

**Yang beneran menang di Go (dari 6 eksperimen):** cuma `diffutil` (Myers, algoritma
murni tanpa native equivalent di Node) — dan itu pun cuma di rentang menengah.

**Rekomendasi akhir:** STOP migrasi core ke Go. Yang worth cuma modul algoritma murni
spesifik. Sisanya (regex, I/O, crypto, orchestration) tetap di JS.

## M54 — Memory retrieval: ambil memory RELEVAN, bukan cuma "terbaru" (2026-11-14)

**Masalah:** sebelum M54, memory cuma bisa dibaca `getRecentDecisions(5)` — 5
keputusan TERBARU. Keputusan relevan dari 500 task lalu HILANG. Agent "inget"
yang terakhir, bukan yang penting. Ini gap terbesar di arsitektur memory.

**Solusi:** `src/memory-retrieval.js` (BARU) + fungsi query baru di `db.js`.

**`db.js` — fungsi baru:**
- `getAllDecisions()` — semua keputusan (buat scoring)
- `getAllLearningSummaries()` — semua ringkasan learning (sebelumnya GAK ADA cara baca balik!)
- `getDecisionsByKey(key)` — exact match, case-insensitive
- `getDecisionsSince(since)` — filter waktu
- `getMemoryStats()` — statistik (decisions/learning/conversations/snapshots)

**`memory-retrieval.js` — pendekatan:**
- **TF-IDF sederhana** + **recency boost** (half-life 30 hari). Tanpa embedding,
  tanpa dependency — ringan di Termux.
- `tokenize()` — lowercase, buang stopword (ID + EN)
- `buildIdf()` / `scoreRelevance()` — scoring cosine-ish
- `recencyBoost()` — makin baru makin tinggi (0..1)
- `retrieveRelevant(query, opts)` — ambil top-N memory relevan
- `formatMemoryContext(result)` — format siap-inject ke prompt

**Wiring:** `run-task.js` sekarang pakai `retrieveRelevant(instruction)` dengan
**fallback** ke `getRecentDecisions(5)` kalau retrieval gagal — perilaku lama tetap aman.

**Verifikasi (2026-11-14, Termux):**
- `tests/test-memory-retrieval.mjs` → **29 pass, 0 fail** (db + retrieval + distill bareng).
- `bash run-suite.sh` → **1608 pass, 0 fail, 100 file**.
- `tsc --noEmit` → exit 0.

**Catatan:** ini melengkapi komponen ke-12 dari 13 checklist agent (retrieval).
Sisa: context compaction (`distill.js` masih 28 baris, cuma truncate+summarize).

## M55 — Context compaction: komponen ke-13 (TERAKHIR) dari checklist agent (2026-11-14)

**Masalah:** `buildHistoryText` (plan.js) meng-include **ISI FILE PENUH** tiap langkah
READ. Di task panjang (100+ langkah), history bisa jadi ratusan KB yang dikirim ULANG
tiap iterasi — boros token, bisa melewati context window.

**Solusi:** `src/context-compaction.js` (BARU) — kompaksi hierarkis:
1. **Langkah terbaru** (`keepRecent=8`) → detail penuh
2. **Langkah lama** → diringkas 1 baris (aksi + target + status)
3. **Isi file besar** → dipotong (awal 60% + akhir 40%) + placeholder ukuran
4. **Batas total** (`maxTotal=24000` char ≈ 6k token) → dipaksa, termasuk potong
   baris ringkasan kalau perlu

**Hasil terukur:** history 50 langkah × 3000 char → **152.830 char → 18.392 char
(hemat 88%)**.

**Wiring:** `plan.js` sekarang pakai `compactHistory(history).text` di prompt building
(jalur panas). `buildHistoryText` tetap ada (dipakai pesan error di run-task.js).

**BUG yang ketemu & diperbaiki (regresi):** versi awal meringkas `user_condition`
jadi `Langkah N: USER_CONDITION` — **teks hint recovery `[RECOVERY: ...]` HILANG**,
bikin `test-recovery-integration.mjs` gagal (5 pass → 1 fail). Fix: `user_condition`
dan `note` **tidak diringkas** — teksnya disimpan (potong 300/200 char). Ini contoh
nyata kenapa test suite penting: regresi ketahuan langsung.

**Verifikasi (2026-11-14, Termux):**
- `tests/test-context-compaction.mjs` → **26 pass, 0 fail** (bareng memory + distill).
- `tests/test-recovery-integration.mjs` → 5 pass, 0 fail (regresi diperbaiki).
- `bash run-suite.sh` → **1634 pass, 0 fail, 101 file**.
- `tsc --noEmit` → exit 0.

**CHECKLIST AGENT LENGKAP (13/13):** planning, plan-review, task-state, task-journal,
task-contract, task-budget, evidence, completion-gate, recovery, verifier, persistent
memory, retrieval (M54), context compaction (M55).

## M56 — 3 bug kritis ketemu saat TEST PEMAKAIAN NYATA (2026-11-14)

Test otomatis (1634 test) **TIDAK nangkep** 3 bug ini. Ketemu waktu jalanin agent
beneran dengan task multi-langkah + provider nyata (Groq). Pelajaran: test otomatis
+ test pemakaian nyata = dua-duanya perlu.

### BUG 1 (KRITIS) — `systemPromptOverride` MENGGANTI system prompt
`src/plan.js`: `const systemPrompt = systemPromptOverride || SYSTEM_PROMPT`.
Kalau ada override (mis. contract block), **SYSTEM_PROMPT — yang berisi DAFTAR
ACTION VALID — HILANG TOTAL**. Akibatnya model mengarang action sendiri
(`ACTION: READ_FILE` bukan `read`) → parser gagal → **agent mati total** setiap
kali ada contract (yang SELALU ada untuk task normal).
**Fix:** override DIGABUNG (`${base}\n\n${override}`), bukan mengganti.

### BUG 2 — native tool-calling menimpa format teks
Model baru (`gpt-oss-120b`, `qwen3.8-27b`) punya tool-calling bawaan. Mereka balas
`<tool_call><function=BASH>...` atau JSON `{"cmd":[...]}`, **bukan** `ACTION: ...`.
Parser teks gagal total.
**Fix:** kirim `tool_choice: 'none'` di request (`src/providers.js`).

### BUG 3 — `PROVIDER_NAMES` dievaluasi di top-level
`src/providers.js`: `export const PROVIDER_NAMES = loadProviders().map(...)`.
ESM hoisting bisa menjalankan ini SEBELUM `dotenv/config` selesai → `process.env`
kosong → semua apiKey/model kosong.
**Fix:** jadikan lazy (`getProviderNames()` + `PROVIDER_NAMES` sebagai Proxy).

### Hasil test pemakaian nyata (SETELAH fix)
Agent berhasil menyelesaikan task end-to-end:
```
Task: "Baca kalkulator.js, lalu tambahkan fungsi kali(a,b)"
Langkah 1: LIST_DIR .        ✅
Langkah 2: READ kalkulator.js ✅
Langkah 3: EDIT (tambah kali) ✅
Hasil: file kalkulator.js berisi fungsi kali(a,b) yang benar ✅
```

### Masalah provider (BUKAN bug kode, konfigurasi Kian)
- Groq `qwen3.8-27b`: rate limit ITPM (boros token).
- XKIRO: model `qwen3-coder-plus:free` 404 (sudah tidak ada).
- Gemini: API key kosong.

### Verifikasi
- `tests/test-regression-m56.mjs` → **14 pass, 0 fail** (regresi 3 bug).
- `bash run-suite.sh` → **1648 pass, 0 fail, 102 file**.
- `tsc --noEmit` → exit 0.

## M57 — Bersihkan provider cascade: sisakan yang terverifikasi jalan (2026-11-14)

**Hasil tes semua provider (2026-11-14):**

| Provider | Status | Keterangan |
|---|---|---|
| xkiro | ✅ OK | `mistralai/mistral-large-2512` |
| nvidia | ✅ OK | `poolside/laguna-xs-2.1` |
| groq | ✅ OK | `qwen/qwen3.8-27b` |
| xkiro-coder | ❌ 404 | model `qwen/qwen3-coder-plus:free` sudah tidak ada |
| gemini | ❌ | API key kosong |
| openrouter | ❌ 401 | "User not found" |
| mistral | ❌ 429 | rate limit |

**Keputusan:** `DEFAULT_PROVIDERS` dipangkas dari 7 → **3** (xkiro, nvidia, groq).
Cascade sekarang: **xkiro → nvidia → groq**.

**Catatan:** xkiro punya 69 model (Claude Opus 4.8, Sonnet 5.5, Grok 4.7, dll) tapi
sebagian 403 (tidak ada akses). Yang bisa dipakai: `mistralai/mistral-large-2512`,
`mistralai/codestral-2508`.

**Hasil test agent end-to-end (SETELAH bersih):**
```
Task: "Baca kalkulator.js, lalu tambahkan fungsi kali(a,b)"
Langkah 1: LIST_DIR .         ✅ XKIRO
Langkah 2: READ kalkulator.js ✅ XKIRO
Langkah 3: EDIT kalkulator.js ✅ XKIRO
Langkah 4: READ (verifikasi)  ✅ XKIRO
Langkah 5: DONE               ✅
TANPA FALLBACK — XKIRO jalan dari awal sampai selesai.
Agent memverifikasi sendiri hasilnya (baca ulang file).
```

**Verifikasi:** `bash run-suite.sh` → 1648 pass, 0 fail, 102 file. `tsc --noEmit` → exit 0.

## M58 — Ink shell sebagai UI utama (TUI selalu aktif, bukan cuma squad) (2026-11-14)

**Masalah:** TUI (ink) sebelumnya cuma muncul di **squad mode** — yang default OFF.
Jadi 90% pemakaian (chat/task single-agent) gak punya TUI sama sekali. Kian cek
sendiri CLI-nya dan TUI "gak ada efek apa-apa".

**Solusi:** `src/renderer/Shell.tsx` (BARU) — ink shell sebagai UI utama:
- **Header** — model, thread, mode
- **Output area** — scrollable (max 200 baris), semua `print`/`printBlock` masuk sini
- **Input box** — ganti readline (Enter kirim, Tab lengkapi, Ctrl+C keluar)
- **Status bar** — provider + hint

**Cara aktif:** `K_UI=ink` + stdout TTY. Kalau tidak, fallback readline (perilaku lama).

**Arsitektur (boundary tetap bersih):**
- Shell itu "dumb" — cuma render state + kirim input. Semua logic tetap di `repl.js`.
- `src/ui.js` dapat `setUiSink(fn)` — kalau di-set, `print`/`printBlock` kirim ke
  shell alih-alih `console.log`. Kalau null, perilaku lama utuh.
- `repl.js` pakai abstraksi `ask()` — sumbernya readline ATAU shell, loop utama
  tidak berubah.

**Verifikasi:**
- `tests/test-shell.mjs` → **14 pass, 0 fail** (render, API antrean, UI sink, shouldUseInk).
- Render PTY manual: header + output + input + status bar tampil benar.
- `bash run-suite.sh` → **1662 pass, 0 fail, 103 file**.
- `tsc --noEmit` → exit 0.

**Cara pakai:** `K_UI=ink ./bin/kian` (atau `K_UI=ink npm start`).

## M110 — Auto-resume, stream recovery, casual compaction, TUI border, /mcp (2026-12-21)

**Auto-resume (`src/repl.js`):**
- Startup mendeteksi task journal non-terminal (via `listTaskFiles` + `taskSummaryFromJournal`).
- Gate: hanya sesi TTY interaktif (`process.stdout.isTTY`), bisa dimatikan dengan `AUTO_RESUME=0`.
- Filter: hanya task 6 jam terakhir (`FRESH_MS`), wajib punya >= 1 aksi, maksimal 2 task terbaru.
- Prompt `Lanjutkan task ini? (y/n)` → `buildResumeInstruction(plan)` → `runInstruction`.
- Journal dari test/pipe tidak memicu prompt (non-TTY) → test suite tidak nyangkut.

**Stream recovery (`src/run-casual.js`):**
- Kalau provider mati di tengah streaming, `raw` partial tetap dipakai (tidak throw selama ada teks).
- Reply ditandai `[Stream terputus di tengah — jawaban di atas parsial.]`.

**Auto-compact casual (`src/run-casual.js`):**
- `buildCasualHistoryText`: kalau > 30 pesan atau > 15K char → pesan lama diringkas 1 baris
  dalam `[Ringkasan N pesan sebelumnya]`, 10 pesan terbaru tetap detail. Pesan TERBARU diprioritaskan.
- Command list di CASUAL_SYSTEM: `/connect` → `/mcp`, + `/setup`.

**TUI (`src/renderer/`):**
- Outer border round `#C46A4A` di Shell; border `#444` di MainContent.
- HistoryItemDisplay: label `[YOU]` / `[KATSUKI]` / `[INFO]`, wrap, marginBottom 1.
- Footer: `⏳ <status>` saat busy, simbol ⏎ ⇥ ⌃C, `wrap="truncate-end"`.

**MCP (`mcp/catalog/`, `src/commands/connect.ts`):**
- Catalog dipangkas ke 7 entry: context7, deepwiki, exa, firecrawl, instabox, trends, vercel.
- `/connect` → `/mcp` (list | add <url> | add catalog <id> | info <name>). `toggle`/`key` dihapus.
- `/setup github` (device flow + credential helper), `/setup vercel`.

**Verifikasi:** `bash run-suite.sh` → 2408 pass, 0 fail | 156 file. `tsc --noEmit` → exit 0.

### M110 — TUI anti-flicker (Termux)

**Penyebab kedap-kedip:**
1. `streamChunk` memanggil `setState` per token → Ink repaint seluruh frame tiap token.
2. `PulseLine` timer 660ms jalan terus walau idle → repaint tiap 0.66 dtk.
3. `Spinner` 80ms terlalu cepat untuk repaint Termux.
4. `MainContent` re-render tiap tick walau `lines` gak berubah.

**Fix:**
- `Shell.tsx`: throttle stream — buffer token, flush `STREAM_FLUSH_MS=60`ms sekali; `clearTimeout` di `endStream` + cleanup unmount.
- `PulseLine.tsx`: animasi EKG cuma jalan saat `busy`; idle = frame statis (nol repaint).
- `Spinner.tsx`: `IS_TERMUX` → interval 220ms (desktop tetap 80ms).
- `MainContent.tsx`: `React.memo` — tick spinner gak re-render history.

**Verifikasi:** `tests/test-tui-flicker-m110.mjs` 10 pass; suite 2418 pass, 0 fail | 157 file; tsc 0.

### M110 — Auto-resume spam fix + command handlers (/resume /retry /stop /replan)

**Masalah (dari screenshot):** startup nanya auto-resume buat task test ("tugas edit",
"review kode") dan `/retry` dijawab "Command tidak dikenal" walau ada di registry.

**Fix:**
- `task-context.ts`: journal `meta.source` = `process.env.KIAN_TASK_SOURCE || 'programmatic'`.
- `repl.js`: set `KIAN_TASK_SOURCE='repl'` di startREPL; auto-resume filter
  `head?.meta?.source === 'repl'` — journal test/telegram/web gak lagi bikin prompt.
- `run-task.ts`: `requestStop()` + cek `_stopRequested` di awal loop → status CANCELLED.
- `repl.js`: handler `/resume` (list pending + pick), `/retry` (ulang instruksi
  terakhir), `/replan` (susun ulang rencana), `/stop` (sinyal stop). `/help` diupdate.

**Verifikasi:** `tests/test-auto-resume-m110.mjs` 34 pass; suite 2424 pass, 0 fail | 157 file; tsc 0.

### M110 — TUI anti-flicker #2: output panjang / box tinggi

**Penyebab (dari screenshot):** box MainContent ikut memanjang sepanjang output (grep
puluhan baris) → Ink nulis ulang seluruh box tiap repaint → kedap-kedip di Termux.
Ditambah pushLine per baris = setState per baris = puluhan repaint berturut-turut.

**Fix:**
- `MainContent.tsx`: `maxRows` + `maxCols` props; `estimateRows()` (wrap estimate) dan
  `sliceToRows()` — ambil item TERBARU sampai tinggi terminal penuh, sisanya ditandai
  `… N item di atas (ketik /history buat lihat semua)`. minHeight 6 → 4.
- `Shell.tsx`: kirim `maxRows={termHeight - 11}` + `maxCols={termWidth - 6}`;
  `pushLine` dibatch (`lineQueue`, flush 16ms) — bukan setState per baris;
  `endStream` flush antrean dulu biar urutan gak ketuker; `clear()` buang antrean.

**Verifikasi:** `tests/test-tui-flicker-m110.mjs` 22 pass; suite 2436 pass, 0 fail | 157 file; tsc 0.

### M110 — Fix 3 bug dari tes live 21 Des (gh detect, SSE hold-open, /mcp add <id>)

1. **Deteksi gh selalu gagal** — `execFileSync('gh', ['--version'], { stdio: 'ignore' })` balikin
   `null` → `.includes()` throw → catch → dianggap tidak terinstall. Diperbaiki di
   `src/commands/setup.ts` + `src/core/git-context.ts` (stdio `['ignore','pipe','ignore']`).
   Bonus: `git-context.ts` dulu cek `git auth status` (perintah git, bukan gh) → sekarang
   `gh auth status`. `/setup github` juga cek login sebelum minta `gh auth login --web`.

2. **MCP client timeout ke SSE yang menahan stream** — `parseMcpResponse` dulu `await res.text()`
   (nunggu stream tutup). Sekarang `readSseJsonRpc`: baca `res.body.getReader()` per chunk,
   parse event SSE, berhenti begitu dapat JSON-RPC dengan id cocok, `reader.cancel()`.
   Plus `mcpNotify(url, 'notifications/initialized')` setelah `initialize` (spec MCP).
   `discoverToolsWithStatus()` → `{ tools, statuses: [{name,url,ok,count,error}] }`;
   `discoverTools()` tetap ada (wrapper). repl mencetak `✓/✗ <name>: ...` per koneksi.

3. **`/mcp add <id>` ditolak** — `connect.ts` handler `add` sekarang cek id katalog dulu
   sebelum validasi URL; `/mcp add exa` = `/mcp add catalog exa`. Pesan error nyebut
   dua bentuk yang benar.

**Verifikasi live (Termux, 21 Des):** DeepWiki + Firecrawl 2.7 dtk total, 3+3 tools
(`ask_wiki_question`, `firecrawl_scrape`, …); `getRepoInfo().hasGh === true` (gh 2.107.0).
`tests/test-mcp-gh-fixes-m110.mjs` 14 pass; suite 2450 pass, 0 fail | 158 file; tsc 0.

### M110 — Tool `gh` + identitas GitHub sampai ke model

**Masalah:** gh terinstall + login di sistem, tapi model tetap bilang "tidak punya akses".
Tidak ada tool gh, dan git context tidak membawa username GitHub (plus casual mode
tidak dapat konteks git sama sekali).

**Fix:**
- `src/core/gh.ts` (BARU): helper gh CLI — `ghAvailable`, `ghAuthStatus`, `ghUser`,
  `ghRepoList`, `ghIssueList`, `ghPrList`, `ghIssueCreate`, `ghPrCreate`, `runGhSub`,
  `ghIdentityText`, `ghProfileContext` (login + 5 repo terakhir, cache 60s).
- `tool-registry.ts`: tool `gh` (group exec) — SUB: auth_status | user | repo_list |
  issue_list | pr_list | issue_create | pr_create; TARGET/TITLE/BODY opsional.
- `plan.ts`: parse `ACTION: gh` (SUB wajib; TITLE/BODY/TARGET opsional).
- `run-task.ts`: handler `gh` — read langsung; write (issue_create, pr_create) lewat
  `askApproval(..., { forceAsk: true })`.
- `git-context.ts`: `ghLogin` di info + baris `GitHub: @login (gh CLI login)` di prompt.
- `run-casual.js`: `ghProfileContext()` di-inject ke CASUAL_SYSTEM (username + repo
  terakhir) — "akun github ku apa?" dijawab dari data.
- `agents.js`: `gh` masuk whitelist researcher + coder.

**Verifikasi live:** `ghUser()` → `Kian1904` (kiann); profile → 5 repo terakhir;
`formatGitContext()` → `GitHub: @Kian1904 (gh CLI login)`.
`tests/test-gh-tool-m110.mjs` 24 pass; suite 2474 pass, 0 fail | 159 file; tsc 0.

### M110 — Batas loop dihapus (agent kerja tanpa batas) + compact context

**Keputusan:** `maxLoops` bukan lagi batas keras. Agent bebas bekerja sampai `done` /
`/stop` / recovery engine menghentikan. Yang menjaga biar gak kebablasan:
compact context (`compactHistory` di prompt + `shrinkHistory` in-memory) dan guard
"loop buntu".

**Perubahan:**
- `task-config.ts`: `DEFAULT_MAX_LOOPS = Infinity`; `MAX_LOOPS` env / `agent.maxLoops`
  tetap dihormati kalau diset eksplisit.
- `agents.js`: `maxLoops` dihapus dari researcher/coder/reviewer; `validateAgent`
  boleh tanpa maxLoops.
- `run-task.ts`: loop `for (i=1; i<=maxLoops; i++)` jalan tanpa batas (Infinity);
  header step jadi `LANGKAH 12` (tanpa `/ Infinity`); `shrinkHistory()` tiap 10 langkah
  (keep 30 terbaru, field besar >300 char dipangkas, action/verified utuh);
  guard **stuck loop**: action identik berturut-turut 5× (sig = action+target+command+
  tool+sub+offset+limit+question+pattern+title+todos) → berhenti dengan laporan
  "Task BELUM selesai: action ... diulang 5x berturut-turut tanpa progres".
- `context-compaction.js`: `shrinkHistory(history, {keepRecent=30, maxFieldChars=300})`.
- `repl.js`: `/agent` nampilin `maxLoops: tanpa batas` kalau kosong.

**Verifikasi:** `tests/test-unlimited-loop-m110.mjs` 17 pass; suite 2491 pass, 0 fail |
160 file; tsc 0.

### M110 — Fix loop gh (task tanya-jawab) + temp dir test numpuk

**Gejala:** "apa repo yang paling aktif ku di github?" → gh repo_list sukses berkali-kali,
`ACTION: done` ditolak terus, loop gak jelas. Plus folder `.tmp-kian-m51-*` / `.tmp-kian-m58-*`
numpuk di repo tiap suite jalan.

**Akar masalah:**
1. `evidenceForContract` (core/evidence.ts) + `evidenceFromHistory` (review-engine.ts):
   kriteria `baseline` cuma nerima bukti edit/bash/web/read — `gh` (dan mcp_call, grep,
   glob) dianggap bukan bukti → done ditolak → model ngulang gh.
2. `gh issue_list/pr_list` dengan TARGET username ("Kian1904") → gh error; model ngulang.
3. `gh repo_list` tidak urut aktivitas (updatedAt) → model gak bisa jawab "paling aktif".
4. Test benchmark + test-orchestrator bikin mkdtemp di ROOT repo → numpuk kalau suite di-kill.

**Fix:**
- evidence.ts + review-engine.ts: `gh`, `mcp_call`, `grep`, `glob` (verified) dihitung bukti nyata.
- gh.ts: `badRepoTarget()` — TARGET issue/PR wajib owner/repo, error nyebut contoh + saran
  `SUB: repo_list`; `ghRepoList` pakai `pushedAt`, urut paling baru, format "push terakhir YYYY-MM-DD".
- tool-registry format gh: aturan repo_list tanpa TARGET, TARGET owner/repo, langsung done
  kalau data cukup.
- run-task: gh gagal 5x berturut → stop dengan pesan.
- tests: TMP_HOME/WORK_DIR pindah ke os.tmpdir(); folder `.tmp-kian-*` lama dihapus.

**Verifikasi:** repro mock (gh repo_list → done) selesai 2 panggilan, summary diterima.
`tests/test-gh-answer-gate-m110.mjs` 16 pass.

### M110 — Startup lebih bersih + nama KIAN + footer dedupe

**Dari screenshot:** tengah layar kebanyakan teks (INFO/SYSTEM berlapis), banner masih
"KIANNNNN", footer dobel (StatusBar + PulseLine dua-duanya nampilin model/mode/ctx),
auto-resume nanya task yang sama tiap startup.

**Fix:**
- Nama user-visible: `KIANNNNN` → `KIAN` (banner, printAssistantMessage, system message,
  /help, stdout, SquadView).
- Banner: 3 baris (`KIAN v0.4.0 · N agents · M MCP tools` / model), subtitle dihapus.
- Startup: hapus baris "Ketik instruksi…", "Thread #… dibuat…", "Project instructions
  loaded." (debug-only); system message jadi 1 baris: `KIAN aktif — /help buat daftar command.`
- Footer: StatusBar nampilin model+cwd+ctx+mode; PulseLine cuma saat busy (atau kalau
  StatusBar gak ada) → gak dobel.
- Auto-resume: jawab 'n' → journal ditandai `cancelled` (dismissed by user), gak ditanya lagi.

**Verifikasi:** test pulseline/renderer/shell/context-window/tui-ux/flicker/auto-resume
semua hijau; suite 2507 pass, 0 fail | 161 file; tsc 0.

### M110 — Bug dari tes live di box kian-build (21 Des)

**Temuan (test semua command + 22 action lewat mock provider di box, bukan Termux):**

1. **read/list_dir/glob/grep/todo/ask_user/remember/make_tool/mcp_call tidak set
   `verified: true` di history** → completion gate + review nolak `done`
   ("evidence contract belum lengkap") → task read-only loop sampai guard stuck.
   Fix: `action-results.ts` (buildReadHistory, buildListHistory, buildRememberHistory,
   buildMcpHistory) + pushHistory glob/grep/todo/ask_user/make_tool di `run-task.ts`.
2. **`/update` hardcode `~/k`** → gagal di clone lain (box: `/data/work/k`).
   Fix: repo root dari `import.meta.url` (`src/..`), `execFileSync('git', ['pull', ...], {cwd})`.
3. **`/setup github` spawn `gh auth login --web` walau stdin bukan TTY** → REPL macet
   nunggu device flow 120 dtk. Fix: hanya spawn kalau `process.stdin.isTTY`.
4. **test-gh-answer-gate** gagal di mesin yang gh-nya terinstall tapi belum login.
   Fix: cek `gh auth status` dulu, skip cek repo_list kalau belum login.
5. `node index.js` langsung gagal (import `workspace.js` padahal `.ts`) — entry resmi
   `bin/kian` / `npm start` (`node --import tsx index.js`), bukan bug baru.

**Verifikasi box:** suite 2502 pass, 1 fail (test #4, sudah difix); command /help.. /exit
semua jalan kecuali di atas; action write/append/edit/bash/python/node/mcp_call jalan;
gh butuh login (env), web_search butuh key (env), delegate butuh CLI agent (env).

### M110 — Konsistensi permukaan command (/connect → /mcp)

**Temuan tes live di box kian-build:** rename `/connect` → `/mcp` cuma kena
sebagian. Sisa yang masih nyangkut:

- `src/commands/connect.ts` masih ada, `handleConnect` masih di-import repl.js,
  `/connect` masih diterima sebagai alias.
- `/help` masih mencantumkan `/connect` (dan `/rollback` + `/replan` gak
  disebut walau udah jalan).
- `SLASH_COMMANDS` di `ui.js` hardcoded 8 command dari era lama → completer TAB
  buta ke `/mcp`, `/task`, `/tools`, dst.
- TAB completion TUI di `Shell.tsx` punya list hardcoded sendiri (masih
  `/connect`), padahal `COMMANDS` sudah di-import di file itu.
- `resolveCatalog()` membuang field `authType`/`requiresKey`/`envKeyVar` →
  `/mcp catalog` nampilin semua entry sebagai "(key)", termasuk DeepWiki yang
  no-auth dan Vercel yang OAuth.
- `trends` tidak ditandai `requiresKey` walau deskripsinya bilang Bearer key wajib.

**Fix:**
- `src/commands/mcp.ts` (ganti nama dari connect.ts): subcommand lengkap
  `list | catalog | add <id|url> | info | remove | toggle | key`, `authLabel()`
  jujur (no auth / key opsional / wajib key / oauth_device), alias
  `handleConnect` dipertahankan buat kompatibilitas.
- repl.js: import `handleMcp`, alias `/connect` dibuang, help list di-update
  (+ /rollback, /replan).
- `ui.js`: `SLASH_COMMANDS` diturunkan dari `COMMANDS` (command-registry.js) —
  satu sumber kebenaran, tidak bisa drift lagi.
- `Shell.tsx`: TAB completion pakai `COMMANDS.map(c => c.name)`.
- `mcp/catalog/index.js`: `resolveCatalog()` sekarang meneruskan metadata auth.
- `mcp/catalog/trends.js`: `requiresKey: true`.

**Tes baru:** `tests/test-command-surface-m110.mjs` (29 assert) — ngunci supaya
`/connect` gak balik, registry tetap urut abjad, SLASH_COMMANDS = registry,
completer jalan, dan metadata auth catalog tidak hilang.

## M112 — Headless wired ke job journal (exit code jujur, timeout 124)

`kian run --headless` sekarang mencatat attempt ke tabel `jobs`/`job_attempts`
milik Theo (M111) — bukan dua sistem terpisah lagi.

**Exit code:**
- `0` task selesai (journal terminal `completed`)
- `1` gagal / dibatalkan / no-progress (alasan di stderr)
- `2` argumen salah / `--cwd` tidak ada (tidak ada attempt dibuka)
- `124` timeout (konvensi GNU timeout) — kelas sendiri, status attempt `timeout`

**Yang berubah:**
- `src/run-headless.ts`: `--job <id>` (opsional) + `--job-name`, `--job-schedule`.
  Attempt dibuka sebelum task jalan, ditutup sesudah journal ditulis. Exit code
  diturunkan dari status journal, bukan dari jalur return.
- Timeout watchdog: exit 124 + attempt `timeout` (bukan `failed`), journal
  di-flush sebelum proses dibunuh.
- `--cwd` tidak ada → exit 2 dan **tidak** membuka attempt (masalah konfigurasi,
  bukan kegagalan kerja).
- `src/config-store.ts`: `KIAN_CONFIG_LOCAL` override path config.local (test).
- `src/providers-registry.ts`: `KIAN_SETTINGS` override path .settings.json (test).

**Tes baru:** `tests/test-headless-jobs-e2e-m112.mjs` (4 kasus, provider palsu
lokal `tests/helpers/fake-provider.mjs`): sukses exit 0 + attempt succeeded,
timeout exit 124 + attempt timeout, cwd salah exit 2 tanpa attempt, dan tidak
ada attempt `succeeded` dengan exit_code != 0.
