# K'

Multi-agent CLI orchestrator dengan memory yang **grow with u** — jalan di Linux, macOS, Windows, dan Termux.

```
KIANNNNN v0.3.0 — Multi-Agent CLI Orchestrator
Model: dari config lo  |  3 agents  |  MCP tools
```

## Kenapa K'

- **Memory evolusi**: setiap task selesai, agent menulis note `.md` dan menautkannya ke note lama (relates / extends / derives / updates) — graph pengetahuan yang tumbuh, bukan chat log yang dungu.
- **Cross-platform beneran**: CI matrix hijau di Ubuntu + macOS + Windows × Node 22/24/26. Termux? Jalan.
- **Hybrid sync**: evolve di device ini (default), atau sambungkan ke cloud/server lo — setup pertama tinggal pilih.
- **Zero-cost default**: analyzer heuristics gratis; LLM cuma kalau lo panggil `--smart`.
- **Tools lengkap**: file, bash, web, Python/Node runtime, MCP — semua lewat approval gate.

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
kian               # REPL interaktif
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
/memory                       # status memory graph
/memory list <query>          # cari note
/memory evolve [--smart]      # evolve pass (--smart = pakai LLM, default heuristics)
/memory export [file]         # bundle note → file JSON
/memory import <file>         # bundle → tulis + reindex
/memory push | pull | syncall # cloud sync (mode cloud)
/setup                        # lihat/ubah config sync
/model                        # ganti provider/model
/status                       # model, mode, context, evolve queue
```

## Memory: grow with u

```
task selesai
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

## Development

```bash
bash run-suite.sh        # full test suite (~119 file)
npx tsc -p tsconfig.json --noEmit   # typecheck
```

CI: 3 OS × 3 Node + typecheck, dengan dedupe (1 matrix per commit).
Cloud build: repo ini di-desain jalan di machine murahan — build & test berat
bisa dilempar ke cloud/server tanpa mengorbankan privasi note.

## License

MIT
