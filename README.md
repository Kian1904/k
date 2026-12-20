# K'

Multi-agent CLI orchestrator dengan memory yang **grow with u** — jalan di Linux, macOS, Windows, dan Termux.

```
KIANNNNN v0.4.0 — Multi-Agent CLI Orchestrator
Model: dari config lo  |  3 agents  |  23 tools  |  MCP
```

## Kenapa K'

- **Memory evolusi**: setiap task selesai — termasuk yang gagal — agent menulis note `.md` dan menautkannya ke note lama (relates / extends / derives / updates). Graph pengetahuan yang tumbuh, bukan chat log yang dungu. Memory yang sama dipakai di jalur task **dan** chat casual.
- **Task journal**: tiap langkah task dicatat ke `.jsonl`. `/task list` dan `/task show <id>` buat lihat apa yang sebenarnya terjadi — aksi mana yang terverifikasi, mana yang gagal dan kenapa.
- **Cross-platform beneran**: CI matrix hijau di Ubuntu + macOS + Windows × Node 22/24/26. Termux? Jalan.
- **Hybrid sync**: evolve di device ini (default), atau sambungkan ke cloud/server lo — setup pertama tinggal pilih.
- **Zero-cost default**: analyzer heuristics gratis; LLM cuma kalau lo panggil `--smart`.
- **Tools lengkap**: 23 tool bawaan (file, shell, runtime, web, meta) + MCP — semua lewat approval gate.
- **Plugin**: tool sendiri tinggal drop `.mjs` di `~/.kian_data/plugins/`, langsung kebaca. Gak perlu fork.
- **Dua muka**: TUI Ink di terminal, `kian web` di browser — pipeline-nya sama persis.

## Install

```bash
git clone https://github.com/Kian1904/k.git
cd k
npm install       # tsx ikut ke-install (dependency biasa)
npm link          # bikin command `kian` global
```

Mau ikut test/typecheck? `npm install --include=dev` (butuh typescript + @types).

Butuh **Node >= 22.5** (untuk `node:sqlite` built-in). Cek: `node --version`.

## Menjalankan

```bash
kian               # REPL interaktif (TUI Ink kalau stdout TTY)
kian web           # UI browser di http://127.0.0.1:3080
kian web --port N  # ganti port (env: KIAN_WEB_PORT)
kian --help        # bantuan + daftar provider
kian --version     # versi
npm start          # alternatif tanpa npm link
```

## Setup pertama

Saat pertama jalan, agent nanya:

```
⚡ Setup pertama — memory sync (WS-1 "grow with u")
Connect to cloud or your server to sync evolve? [local/cloud] (default: local)
```

- **local** (default): evolve jalan di device ini. Nol infrastruktur, nol biaya.
- **cloud**: note di-push ke repo/server lo, evolve di sana. Butuh URL
  (git remote private disarankan, atau base URL HTTP server).

Semua pilihan tersimpan di `config.local.yaml` (gitignored, private).
Ubah kapan saja: `/setup`.

## Konfigurasi

| File | Isi | Git? |
|---|---|---|
| `.env` | API keys/token SAJA | gitignored |
| `config.local.yaml` | routing model, MCP, preferensi sync | gitignored |
| `config.template.yaml` | default yang aman | committed |

Precedence: `config.local.yaml` menimpa `config.template.yaml` per key.

## Perintah utama

```
# Sesi & model
/help                         # daftar perintah
/model                        # buka picker model interaktif (↑↓ Enter)
/agent [name]                 # pilih agent ber-role (researcher/coder/reviewer)
/mode safe|wellwell|yolo      # mode approval
/status                       # model, provider, cwd, mode, context, thread
/usage                        # statistik pemakaian sesi
/clear | /reset               # thread baru
/history | /save | /load      # riwayat & arsip percakapan

# Task
/task                         # daftar task journal
/task show <id>               # detail: aksi ✓/✗, acceptance, catatan
/plan <task>                  # dry-run dekomposisi, tanpa eksekusi
/squad <task>                 # multi-agent (plan + eksekusi)
/route on|off|test <task>     # auto-routing task kompleks ke squad
/rollback                     # rollback edit terakhir

# Memory
/memory                       # status memory graph
/memory list <query>          # cari note
/memory show <id>             # baca satu note
/memory evolve [--smart]      # evolve pass (--smart = pakai LLM)
/memory export|import <file>  # bundle note ↔ file JSON
/memory push|pull|syncall     # cloud sync (mode cloud)

# Tools & koneksi
/tools                        # daftar 23 tool agent
/plugin list|reload|enable|disable|mode
/connect [add <url> | toggle <name>]   # MCP
/auth                         # kredensial provider
/setup                        # config sync
```

## Tools

23 tool bawaan, semuanya lewat approval gate:

```
file    edit · write · append · mkdir · read · delete · rename · move · list_dir · glob · grep
shell   bash · python · node
web     web_search · web_fetch
meta    remember · delegate · mcp_call · chat · todo · ask_user
akhir   done
```

- `glob` / `grep` — cari file & isi tanpa nyuruh model nebak path.
- `todo` — rencana langkah yang kelihatan di UI, bukan di kepala model.
- `ask_user` — agent boleh balik nanya di tengah task.
- `mcp_call` — semua MCP tool jadi first-class di prompt.

## Plugin

Tool sendiri, tanpa fork:

```bash
mkdir -p ~/.kian_data/plugins
cat > ~/.kian_data/plugins/halo.mjs <<'EOF'
export default {
  name: 'halo',
  summary: 'Balas sapaan',
  format: 'Format halo:\nREASONING: <alasan singkat>\nACTION: halo\nTARGET: <nama>',
  async run(ctx) {
    return { ok: true, output: `Halo ${ctx.args.TARGET ?? 'dunia'}` };
  },
  needsApproval: false, // true → lewat approval gate dulu
};
EOF
```

`/plugin reload` → tool baru langsung masuk registry (cek: `/tools`).
`/plugin mode minimal|standard|full` buat milih preset tool — `minimal` =
file/exec + meta dasar, `standard` = semua bawaan, `full` = bawaan + plugin
(default). State disimpan di `~/.kian_data/plugins.json`.

## Memory: grow with u

```
task selesai / gagal
  → agent menulis note .md (vault Obsidian-readable)
  → evolve pass: cari kandidat mirip
      → heuristics (default): keyword overlap + deteksi konflik
      → --smart: 1 LLM call per BATCH (id karangan divalidasi)
  → link typed: relates / extends / derives / updates
  → note konflik di-supersede (is_latest)
```

- File `.md` = data yang portable; SQLite = index yang bisa dibangun ulang.
- Sync antar device = tukar file `.md` (bundle JSON), bukan db.
- Note ber-secret TIDAK pernah ikut bundle — tetap lokal.
- Auto-sync berkala saat idle: `/setup sync interval <menit>`.

## Development

```bash
bash run-suite.sh                     # full test suite (145 file)
npx tsc -p tsconfig.json --noEmit     # typecheck
```

CI: 3 OS × 3 Node + typecheck, dengan dedupe (1 matrix per commit).
Cloud build: repo ini di-desain jalan di machine murahan — build & test berat
bisa dilempar ke cloud/server tanpa mengorbankan privasi note.

## License

MIT
