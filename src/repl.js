// src/repl.js — Main REPL shell loop and CLI router

import readline from 'readline';
import fs from 'fs';
import path from 'path';
import { askWithFallback, PROVIDER_NAMES, setModelPrimary, getModelPrimary } from './providers.ts';
import { runCasual } from './run-casual.js';
import { runInstruction, getActiveAgent, setActiveAgent, listAgents, plan, executePlan } from './orchestrator.ts';
import { discoverTools } from '../mcp/client.js';
import { print, printBlock, printUserMessage, printAssistantMessage, printSystemMessage, printAssistantReply, header, sep, blank, PROMPT, completer, banner, setUiSink, setStreamSink } from './ui.js';
import { createSquadUiState, applySquadEvent, renderPlainSquad, shouldUseInk } from './squad-ui.js';
import { startInkSquadUi } from './renderer/SquadView.tsx';
import { readEnv } from './env.js';
import { classifyIntent } from './intent.js';
import { readFileSafe, loadAgentMd } from './utils/fs.js';
import { handleModel } from './commands/model.ts';
import { setActiveShell } from './core/active-shell.ts';
import { handleMemory } from './commands/memory.ts';
import { handleTools } from './commands/tools.ts';
import { createMemoryAutoSync } from './core/memory-auto-sync.ts';
import { handleUsage } from './commands/usage.ts';
import { handleMcp } from './commands/mcp.ts';
import { handleAuth } from './commands/auth.ts'; // BARU
import { handleTask } from './commands/task.ts'; // M99
import { isDangerous } from './approval.ts';
import { createApprovalQueue } from './approval-queue.js';
import { MODES, normalizeMode, MODE_DESCRIPTIONS } from './modes.js';
import { createApprovalController, createSessionStats } from './core/repl-session.ts';
import { handleRollback } from './core/rollback.ts';
import { routeTask, describeRouting } from './optional/routing.ts';
import { reviewPlan, MAX_REPLANS } from './plan-review.js';

const DEBUG = process.argv.includes('--debug');
const dbg = (...args) => { if (DEBUG) console.log('[DEBUG:repl]', ...args); };

// Session allowed (stateful authorization per session)
const sessionAllowed = new Set();

// Mode approval aktif buat sesi ini (default SAFE — semua minta approval).
let approvalMode = normalizeMode(readEnv('MODE')) || MODES.SAFE;

// Auto-routing ke squad: DEFAULT OFF. Aktifin pakai /route on.
// Sengaja opt-in: squad itu N panggilan LLM, gak boleh jalan diam-diam.
let autoRoute = readEnv('AUTOROUTE') === '1';

// M96 — shell TUI disimpan di scope modul supaya helper (updateCtxIndicator,
// updateModelLabel, wireProviderHook) bisa akses. Sebelumnya `shell` cuma
// lokal di startREPL → helper module-level kena "shell is not defined".
let shell = null;

async function startREPL() {
  // M110: tandai task yang jalan dari REPL interaktif — cuma ini yang layak
  // di-auto-resume saat startup (journal dari test/telegram/web diabaikan).
  process.env.KIAN_TASK_SOURCE = 'repl';

  // M68 tahap-4: tui.js ANSI-manual dihapus — ink shell satu-satunya TUI.
  // Fallback non-TTY = plain text, tanpa clear-screen manual.

  // M79 (WS-1 hybrid): onboarding setup pertama — nanya sync mode sekali.
  // Default LOCAL, skip total kalau bukan TTY (CI/pipe ga pernah nyangkut).
  try {
    const { runOnboarding } = await import('./core/onboarding.ts');
    await runOnboarding();
  } catch {
    // onboarding ga boleh pernah nge-block boot
  }

  // ── M58: ink shell (opsional) ──────────────────────────────────────────────
  // Kalau K_UI=ink + TTY, pakai ink shell sebagai UI utama. Semua output
  // (print/printBlock/dll) di-redirect ke shell, dan input diambil dari shell.
  // Kalau tidak, fallback ke readline seperti biasa — perilaku lama tetap utuh.
  const useInkShell = shouldUseInk();
  shell = null;
  let shellInputResolve = null;
  let shellInputQueue = [];
  // M80i — shell instance global, biar /model pick bisa buka picker di TUI
  // yang sama (bikin Ink instance kedua = rebut stdin = picker ga tampil).
  setActiveShell(shell);

  if (useInkShell) {
    const { startShell } = await import('./renderer/Shell.tsx');
    shell = startShell(
      {
        model: 'memuat...',
        thread: '-',
        mode: approvalMode,
        provider: getModelPrimary() ?? '',
        lines: [],
        busy: false,
        status: '',
        cwd: process.cwd(),
        evolveQueue: 0,
      },
      (value) => {
        // Input dari shell → antre buat loop utama
        if (shellInputResolve) {
          const r = shellInputResolve;
          shellInputResolve = null;
          r(value);
        } else {
          shellInputQueue.push(value);
        }
      },
      () => { process.exit(0); },
    );
    setActiveShell(shell);
    // Redirect semua output UI ke shell
    setUiSink((kind, text) => shell.api.pushLine({ kind, text }));
    // M80h: streaming reply → state.streaming shell (bukan stdout mentah).
    setStreamSink((text) => {
      if (!shell) return;
      shell.api.streamChunk(text);
    });
  }

  const rl = useInkShell ? null : readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    completer
  });

  const ask = (question) => {
    if (useInkShell) {
      // Ambil dari antrean shell; kalau kosong, tunggu input berikutnya.
      if (shellInputQueue.length > 0) return Promise.resolve(shellInputQueue.shift());
      // M103: approval/ask_user di tengah task — TUI ngunci input saat busy,
      // jadi pertanyaan ga bisa dijawab. Buka kunci selama nunggu jawaban.
      if (shell?.api?.setAwaitingInput) shell.api.setAwaitingInput(true);
      return new Promise(resolve => {
        shellInputResolve = (value) => {
          if (shell?.api?.setAwaitingInput) shell.api.setAwaitingInput(false);
          resolve(value);
        };
      });
    }
    return new Promise(resolve => rl.question(question, resolve));
  };

  const approvalController = createApprovalController({
    ask,
    print,
    approvalMode: () => approvalMode,
    sessionAllowed,
    prompt: PROMPT,
  });
  // M84 (WS-4 paralel wave, sisa): worker squad dalam satu wave jalan paralel
  // (executePlan pakai Promise.allSettled). Prompt approval-nya harus FIFO —
  // ask() readline/shell cuma bisa nanya satu-satu; dua worker yang minta izin
  // barengan bakal rebutan resolver. Telegram udah pakai createApprovalQueue
  // sejak M28; REPL belum.
  const askApproval = createApprovalQueue(approvalController);

  // M91: action `ask_user` — tanya user di tengah task (pakai jalur input yang sama).
  const askUser = (question, options) => {
    const optText = Array.isArray(options) && options.length
      ? `\n${options.map((o, k) => `${k + 1}. ${o}`).join('\n')}`
      : '';
    return ask(`\n❓ ${question}${optText}\n> `);
  };

  // M87 (WS-1 sisa M76): auto-sync memory berkala. taskBusy=true selama task /
  // plan / squad jalan → scheduler nunggu, ga rebutan sama kerjaan utama.
  let taskBusy = false;
  const withBusy = async (fn) => {
    taskBusy = true;
    try { return await fn(); } finally { taskBusy = false; }
  };

  // Session stats
  const { stats, trackProvider, trackAction } = createSessionStats();

  let availableTools = [];
  try {
    // M110: pakai versi berstatus — error per koneksi disebut, bukan "0 tool".
    const { discoverToolsWithStatus } = await import('../mcp/client.js');
    const disc = await discoverToolsWithStatus();
    availableTools = disc.tools;
    for (const st of disc.statuses) {
      if (!st.ok) print('mcp_init', `✗ ${st.name}: ${st.error}`);
    }
  } catch (err) {
    print('mcp_init', `Gagal discover tools: ${err.message}`);
  }

  const agentMd = loadAgentMd();

  // M92: muat plugin tool sebelum banner + sesi mulai (plugin ikut ke prompt).
  try {
    const { ensurePluginsLoaded } = await import('./core/plugins.ts');
    await ensurePluginsLoaded();
  } catch { /* plugin ga boleh matiin repl */ }
  const currentModel = getModelPrimary();
  // M80: fallback = provider pertama yang aktif, BUKAN label xkiro hardcoded.
  const providerLabel = currentModel
    ? (PROVIDER_NAMES.find(p => p.key === currentModel)?.label || currentModel)
    : (PROVIDER_NAMES[0]?.label ?? '(belum ada provider)');
  // M80i — model id yang lagi dipakai (untuk tanda "← dipakai" di picker).
  let currentModelId = null;
  try {
    const { loadProviders } = await import('./providers-registry.ts');
    currentModelId = loadProviders().find(p => p.name === currentModel)?.model ?? null;
  } catch { /* registry ga siap */ }
  const modelLabel = currentModelId
    ? `${providerLabel} · ${currentModelId}`
    : providerLabel;

  const agentList = listAgents();
  // M80m — versi dari package.json (sebelumnya hardcode 0.2.0, padahal 0.3.0).
  let pkgVersion = '0.0.0';
  try {
    pkgVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? pkgVersion;
  } catch { /* package.json ga kebaca → fallback */ }
  banner(pkgVersion, modelLabel, agentList.length, availableTools.length);

  // M58: update header shell dengan info model yang sebenarnya
  if (shell) {
    shell.api.setState({
      model: modelLabel,
      mode: approvalMode,
      currentModel: currentModelId ?? null,
    });
  }

  if (availableTools.length > 0) {
    print('mcp_init', `${availableTools.length} tool: ${availableTools.map(t => t.name).join(', ')}`);
  }
  if (agentMd) dbg('Project instructions loaded.');

  try {
    const { distillIfNeeded } = await import('./distill.js');
    await distillIfNeeded(askWithFallback);
  } catch (err) {
    print('distill', `Dilewati: ${err.message}`);
  }

  const { createThread, logStep, getConversation, getRecentConversation } = await import('./db.ts');
  let threadId = createThread();
  if (shell) shell.api.setState({ thread: threadId });
  updateCtxIndicator(threadId);

  printSystemMessage(`k aktif — /help buat daftar command.`);

  // M110: auto-resume — deteksi journal non-terminal, tanya user.
  // Hanya di sesi TTY interaktif (test/pipe gak boleh nyangkut nunggu input),
  // cuma task yang baru (6 jam terakhir), dan yang punya aksi nyata.
  try {
    const isInteractive = Boolean(process.stdout.isTTY) && readEnv('AUTO_RESUME') !== '0';
    if (isInteractive) {
      const { listTaskFiles, taskSummaryFromJournal, readJournal } = await import('./task-journal.ts');
      const { planResume, buildResumeInstruction } = await import('./experimental/task-resume.js');
      const now = Date.now();
      const FRESH_MS = 6 * 60 * 60 * 1000;
      const files = listTaskFiles();
      const pending = files
        .map(f => ({ file: f, summary: taskSummaryFromJournal(f) }))
        .filter(x => {
          const s = x.summary;
          if (!s || s.terminal) return false;
          if (s.actions < 1) return false;
          // M110: cuma task dari REPL interaktif — journal test/telegram/web
          // bikin prompt spam tiap startup.
          const head = readJournal(x.file)[0];
          if (head?.meta?.source !== 'repl') return false;
          const t = new Date(s.updatedAt || s.startedAt || 0).getTime();
          return Number.isFinite(t) && now - t <= FRESH_MS;
        })
        .sort((a, b) => {
          const ta = new Date(a.summary.updatedAt || 0).getTime();
          const tb = new Date(b.summary.updatedAt || 0).getTime();
          return tb - ta;
        })
        .slice(0, 2);
      if (pending.length > 0) {
        for (const p of pending) {
          const plan = planResume(p.file);
          if (!plan.canResume) continue;
          const goal = (plan.goal || '').slice(0, 80);
          print('info', `Ada task yang belum selesai: "${goal}" (${plan.completedActions.length}✓ ${plan.failedActions.length}✗)`);
          const ans = await ask('  Lanjutkan task ini? (y/n): ');
          if (ans.trim().toLowerCase() === 'y') {
            const resumeInstruction = buildResumeInstruction(plan);
            logStep({ threadId, role: 'user', content: `[RESUME] ${plan.goal}` });
            await withBusy(() => runInstruction(resumeInstruction, agentMd, availableTools, threadId, stats, trackProvider, trackAction, isDangerous, askApproval, askUser));
            updateCtxIndicator(threadId);
            break; // resume satu task, jangan tanya yang lain
          }
          // M110: jawab 'n' → tandai task cancelled biar gak ditanya tiap startup.
          try {
            const { appendEntry } = await import('./task-journal.ts');
            const entries = readJournal(p.file);
            const lastSeq = Number(entries[entries.length - 1]?.seq) || 0;
            appendEntry({ path: p.file, lastSeq }, { type: 'status', status: 'cancelled', reason: 'dismissed by user' });
          } catch { /* best-effort */ }
        }
      }
    }
  } catch {
    // auto-resume best-effort
  }

  // M87: scheduler auto-sync — tick 30 dtk, yang nentuin jalan/gak = config
  // `sync.intervalMin` + mode cloud (lihat core/memory-auto-sync.ts).
  const autoSync = createMemoryAutoSync({ isBusy: () => taskBusy });
  autoSync.start();

  while (true) {
    const input = await ask(PROMPT);
    // `let`, bukan `const` — auto-routing nyuntik prefix /squad ke sini.
    let instruction = input.trim();
    if (!instruction) continue;

    // /exit
    if (instruction.toLowerCase() === '/exit') {
      blank();
      print('info', 'Bye.');
      rl.close();
      process.exit(0);
    }

    // /usage
    if (instruction.toLowerCase() === '/usage') {
      handleUsage(stats);
      continue;
    }

    // /model [arg]
    if (instruction.toLowerCase().startsWith('/model')) {
      const arg = instruction.split(' ').slice(1).join(' ').trim();
      await handleModel(arg);
      continue;
    }

    // /memory [sub]
    if (instruction.toLowerCase().startsWith('/memory')) {
      const arg = instruction.split(' ').slice(1).join(' ').trim();
      await handleMemory(arg);
      continue;
    }

    // /tools [filter|mcp] — M83: daftar action dari tool registry (+ MCP pool, M86)
    if (instruction.toLowerCase().startsWith('/tools')) {
      const arg = instruction.split(' ').slice(1).join(' ').trim();
      handleTools(arg, availableTools);
      continue;
    }

    // /plugin [list|reload|enable|disable|mode|path] — M92: plugin tool loader
    if (instruction.toLowerCase().startsWith('/plugin')) {
      const arg = instruction.split(' ').slice(1).join(' ').trim();
      const { handlePlugin } = await import('./commands/plugin.ts');
      await handlePlugin(arg);
      continue;
    }

    // /setup — M79: konfigurasi sync (hybrid local/cloud)
    if (instruction.toLowerCase().startsWith('/setup')) {
      const arg = instruction.split(' ').slice(1).join(' ').trim();
      const { handleSetup } = await import('./commands/setup.ts');
      await handleSetup(arg);
      continue;
    }

    // /update — M109c: git pull update k dari repo (jalan di TUI & TTY).
    // M110 fix: repo root diambil dari lokasi file ini, bukan hardcode ~/k
    // (di box lain / clone lain, ~/k gak ada → gagal).
    if (instruction.toLowerCase().startsWith('/update')) {
      print('info', 'Mencari update dari repo...');
      const { execFileSync } = await import('node:child_process');
      const { fileURLToPath } = await import('node:url');
      const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
      try {
        const out = execFileSync('git', ['pull', 'origin', 'master'], { cwd: repoRoot, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
        print('update', String(out).trim().split('\n').pop() || 'sudah terbaru.');
        print('info', 'Restart k untuk menerapkan update.');
      } catch (err) {
        print('error', `Gagal update: ${String(err.stderr || err.message || err).trim().split('\n').slice(-1)[0]}`);
      }
      continue;
    }

    // /rollback [filepath]
    if (instruction.toLowerCase().startsWith('/rollback')) {
      const filepath = instruction.split(' ')[1];
      await handleRollback(filepath, { ask, print, printBlock, sep });
      continue;
    }

    /* legacy rollback handler removed; behavior lives in core/rollback.ts.
    /* if (instruction.toLowerCase().startsWith('/rollback')) {
      const filepath = instruction.split(' ')[1];
      if (!filepath) {
        const { listSnapshots } = await import('./db.ts');
        const snaps = listSnapshots();
        if (snaps.length === 0) {
          print('rollback', 'Belum ada snapshot tersimpan.');
        } else {
          print('rollback', 'File yang punya snapshot:');
          snaps.forEach(s => printBlock(`${s.filepath}  —  ${s.versions} versi, terakhir: ${s.last_snapshot}`, 6));
        }
        continue;
      }

      const { getLatestSnapshot } = await import('./db.ts');
      const snap = getLatestSnapshot(filepath);
      if (!snap) {
        print('rollback', `Tidak ada snapshot untuk ${filepath}.`);
        continue;
      }
      const { showDiff } = await import('./diff.js');
      const current = readFileSafe(filepath);

      // Snapshot file BARU (is_new_file=1): rollback = balik ke kondisi sebelum
      // file dibuat, yaitu file itu TIDAK ADA — hapus, jangan tulis kosong.
      if (snap.is_new_file) {
        if (current === '(file tidak ditemukan)') {
          print('rollback', 'File sudah tidak ada — tidak ada yang perlu di-rollback.');
          continue;
        }
        print('diff', `${filepath}  (file BARU — rollback = hapus file)`);
        printBlock(showDiff(current, ''));
        sep();
        const delConfirm = await ask('  Hapus file ini untuk rollback? (y/n): ');
        if (delConfirm.trim().toLowerCase() === 'y') {
          try {
            fs.unlinkSync(filepath);
            print('rollback', `${filepath} dihapus (kondisi sebelum file dibuat).`);
          } catch (err) {
            print('error', `Gagal menghapus file: ${err.message}`);
          }
        } else {
          print('rollback', 'Dibatalkan.');
        }
        continue;
      }

      print('diff', `${filepath}  (current → snapshot ${snap.created_at})`);
      const currentMissing = current === '(file tidak ditemukan)';

      // Snapshot KOSONG sementara file masih ada = kita gak punya isi asli buat
      // dipulihin. Nulis "" ke disk = MENGHAPUS ISI FILE, bukan rollback.
      // Jangan pernah lakuin itu — lebih baik kasih tau daripada kehilangan data.
      if (!currentMissing && !snap.content) {
        print('rollback', `Snapshot ${snap.created_at} kosong — tidak ada isi untuk dikembalikan.`);
        print('rollback', 'Rollback DIBATALKAN biar isi file sekarang gak ketimpa kosong.');
        continue;
      }

      printBlock(showDiff(currentMissing || current.startsWith('(ACCESS DENIED') ? '' : current, snap.content));
      sep();
      // File HILANG tapi ada snapshot berisi: itu jejak file yang di-DELETE.
      // Rollback = PULIHIN, bukan nulis "(file tidak ditemukan)" ke disk.
      const promptText = currentMissing
        ? '  File sudah tidak ada. Pulihkan dari snapshot? (y/n): '
        : '  Rollback ke snapshot ini? (y/n): ';
      const confirm = await ask(promptText);
      if (confirm.trim().toLowerCase() === 'y') {
        try {
          // Buat direktori induk kalau file aslinya di subfolder yang udah gak ada.
          const parent = path.dirname(filepath);
          if (parent && !fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
          fs.writeFileSync(filepath, snap.content, 'utf8');
          print('rollback', currentMissing
            ? `${filepath} DIPULIHKAN dari snapshot ${snap.created_at}.`
            : `${filepath} dikembalikan ke snapshot ${snap.created_at}.`);
        } catch (err) {
          print('error', `Gagal tulis ${filepath}: ${err.message}`);
        }
      } else {
        print('rollback', 'Dibatalkan.');
      }
      continue;
    }
    */

    // /mcp [list | add | toggle | catalog | key]
    if (instruction.toLowerCase().startsWith('/task')) {
      const arg = instruction.slice(5).trim();
      await handleTask(arg);
      continue;
    }
    if (instruction.toLowerCase().startsWith('/mcp')) {
      const arg = instruction.split(' ').slice(1).join(' ').trim();
      const changed = await handleMcp(arg);
      if (changed) {
        try {
          const { discoverToolsWithStatus } = await import('../mcp/client.js');
          const disc = await discoverToolsWithStatus();
          availableTools = disc.tools;
          for (const st of disc.statuses) {
            if (st.ok) print('mcp_init', `✓ ${st.name}: ${st.count} tools`);
            else print('mcp_init', `✗ ${st.name}: ${st.error}`);
          }
          print('mcp_init', `${availableTools.length} tool aktif: ${availableTools.map(t => t.name).join(', ') || '(tidak ada)'}`);
        } catch (err) {
          print('mcp_init', `Gagal rediscover: ${err.message}`);
        }
      }
      continue;
    }

    // /auth - BARU
    if (instruction.toLowerCase().startsWith('/auth')) {
      const arg = instruction.split(' ').slice(1).join(' ').trim();
      await handleAuth(arg, ask);
      continue;
    }

    // ── AUTO-ROUTING: task kompleks → squad (kalau diaktifin) ─────────────
    // Ditaruh SEBELUM dispatch /squad manual, jadi task kompleks langsung
    // masuk jalur squad tanpa user ngetik /squad.
    if (autoRoute && !instruction.trim().startsWith('/')) {
      const verdict = routeTask(instruction);
      if (verdict.route === 'squad') {
        print('auto', `Auto-route → squad: ${verdict.reason}`);
        let boleh = true;
        if (verdict.shouldAsk) {
          const a = await askApproval(
            `jalankan SQUAD multi-agent buat task ini`,
            { forceAsk: true }
          );
          boleh = a.approved;
          if (!boleh) print('info', 'Oke, gue kerjain single-agent aja.');
        }
        if (boleh) {
          // Tipu jalur /squad dengan nyuntik prefix — satu jalur eksekusi,
          // gak ada logika squad yang kedobel.
          instruction = '/squad ' + instruction;
        }
      } else {
        print('auto', `Single-agent: ${verdict.reason}`);
      }
    }

    // /agent - pilih/list agent ber-role (PoC multi-agent)
    if (instruction.toLowerCase().startsWith('/agent')) {
      const arg = instruction.split(' ').slice(1).join(' ').trim();
      if (!arg) {
        const active = getActiveAgent();
        print('info', 'Agent tersedia:');
        listAgents().forEach(a => {
          const mark = active && active.name === a.name ? '  [AKTIF]' : '';
          printBlock(`${a.name.padEnd(11)} ${a.label}  —  ${a.description}${mark}`, 2);
        });
        print('info', `Agent aktif: ${active ? active.name : 'generic (default, semua tool)'}`);
        print('info', 'Pakai: /agent <nama>   atau   /agent off (kembali ke generic).');
      } else if (['off', 'default', 'none', 'generic'].includes(arg.toLowerCase())) {
        setActiveAgent(null);
        print('info', 'Balik ke agent generic (semua tool, prompt bawaan).');
      } else {
        try {
          const agent = setActiveAgent(arg.toLowerCase());
          print('info', `Agent aktif: ${agent.name} ${agent.label} — ${agent.description}`);
          print('info', `Aksi diizinkan: ${agent.actions.join(', ')} | maxLoops: ${agent.maxLoops ?? 'tanpa batas'}`);
        } catch (err) {
          print('warn', err.message);
        }
      }
      continue;
    }

    // /help - show available commands
    // /status — status lengkap sesi (M69 konsep C)
    if (instruction.toLowerCase() === '/status') {
      const { detectEnvironment } = await import('./env-intel.js');
      let cwd = process.cwd();
      try { cwd = detectEnvironment().cwd; } catch { /* pakai process.cwd */ }
      const cwdShort = cwd === '/' ? '/' : cwd.replace(/^\/data\/data\/com\.termux\/files\/home/, '~');
      const history = getRecentConversation(threadId, 200);
      const { estimateTokens } = await import('./context-compaction.js');
      const chars = history
        .map((h) => (typeof h.content === 'string' ? h.content : JSON.stringify(h.content ?? '')))
        .join('\n');
      const used = estimateTokens(chars);
      const ctxPct = Math.max(0, Math.min(100, Math.round((used / 32000) * 100)));
      printBlock([
        `model     : ${modelLabel}`,
        `provider  : ${getModelPrimary() ?? '(cascade)'}`,
        `cwd       : ${cwdShort}`,
        `mode      : ${approvalMode.toUpperCase()}`,
        `thread    : #${threadId}`,
        `agents    : ${listAgents().length} registered`,
        `mcp tools : ${availableTools.length}`,
        `context   : ${ctxPct}% (~${used} / 32000 token)`,
      ], 1);
      continue;
    }

    if (instruction.toLowerCase().startsWith('/mode')) {
      const arg = instruction.trim().split(/\s+/)[1];
      if (!arg) {
        print('info', `Mode approval aktif: ${approvalMode.toUpperCase()}`);
        Object.entries(MODE_DESCRIPTIONS).forEach(([m, d]) => {
          const mark = m === approvalMode ? ' ← aktif' : '';
          printBlock(`${m.toUpperCase().padEnd(10)} ${d}${mark}`);
        });
        print('info', 'ganti: /mode safe | /mode wellwell | /mode yolo');
        continue;
      }
      const next = normalizeMode(arg);
      if (!next) {
        print('warn', `Mode "${arg}" gak dikenal. pilihan: safe, wellwell, yolo.`);
        continue;
      }
      approvalMode = next;
      sessionAllowed.clear(); // mode ganti → izin sesi lama jangan kebawa
      if (shell) shell.api.setState({ mode: approvalMode });
      if (next === MODES.YOLO) {
        print('warn', '⚠️  YOLO AKTIF — semua aksi auto-approve, TERMASUK delete/rm/sudo.');
        print('warn', 'Rollback tetap ada buat edit, tapi command shell gak ada jaring pengaman.');
      } else if (next === MODES.WELLWELL) {
        print('session_ok', 'Mode WELL-WELL aktif — edit & bash auto, destruktif tetap ditanya.');
      } else {
        print('info', 'Mode SAFE aktif — semua aksi minta approval.');
      }
      blank();
      continue;
    }

    if (instruction.toLowerCase().startsWith('/route')) {
      const arg = (instruction.trim().split(/\s+/)[1] || '').toLowerCase();
      if (!arg) {
        print('info', `Auto-routing ke squad: ${autoRoute ? 'AKTIF' : 'MATI'}`);
        printBlock('', 2);
        printBlock('Kalau aktif, task kompleks otomatis dikerjakan multi-agent', 2);
        printBlock('tanpa perlu ketik /squad. Task simpel tetap single-agent.', 2);
        printBlock('', 2);
        printBlock('Kontrol: /route on | /route off | /route test <task>', 2);
        continue;
      }
      if (arg === 'on') {
        autoRoute = true;
        print('session_ok', 'Auto-routing AKTIF — task kompleks bakal otomatis ke squad.');
        print('warn', 'Squad = beberapa panggilan LLM. Matiin pakai /route off.');
        continue;
      }
      if (arg === 'off') {
        autoRoute = false;
        print('info', 'Auto-routing MATI — semua task single-agent (kecuali /squad manual).');
        continue;
      }
      if (arg === 'test') {
        // Pakai regex + semua sisa baris, BUKAN split(' ') — biar spasi
        // berlebih dan teks multi-kata gak kepotong salah.
        const sample = instruction.replace(/^\s*\/route\s+test\s+/i, '').trim();
        if (!sample) {
          print('warn', 'Pakai: /route test <contoh task>');
          continue;
        }
        const v = routeTask(sample);
        print('info', `Hasil routing: ${describeRouting(v)}`);
        printBlock(`  confidence : ${v.confidence}`, 2);
        printBlock(`  tanya dulu : ${v.shouldAsk ? 'ya' : 'tidak'}`, 2);
        printBlock(`  sinyal urutan    : ${v.signals.sequences.length}`, 2);
        printBlock(`  sinyal lintas    : ${v.signals.cross.length}`, 2);
        printBlock(`  sinyal riset     : ${v.signals.research.length}`, 2);
        printBlock(`  sinyal review    : ${v.signals.reviews.length}`, 2);
        printBlock(`  task simpel      : ${v.signals.simple ? 'ya' : 'tidak'}`, 2);
        continue;
      }
      print('warn', `Argumen "${arg}" gak dikenal. Pakai: /route on | off | test <task>`);
      continue;
    }

    if (instruction.toLowerCase() === '/help') {
      print('info', 'Daftar perintah yang tersedia:');
      const commands = [
        { cmd: '/help', desc: 'Tampilkan bantuan ini' },
        { cmd: '/exit', desc: 'Keluar dari k' },
        { cmd: '/model', desc: 'Lihat atau ganti model AI' },
        { cmd: '/memory', desc: 'Memory graph: status | list <q> | show <id> | evolve | sync' },
        { cmd: '/tools', desc: 'Daftar action agent (tool registry)' },
        { cmd: '/plugin', desc: 'Plugin tool: list | reload | enable | disable | mode' },
        { cmd: '/usage', desc: 'Statistik penggunaan sesi ini' },
        { cmd: '/task', desc: 'Task journal: list | show <id>' },
        { cmd: '/mcp', desc: 'Kelola koneksi MCP: list | catalog | add | info | remove | toggle | key' },
        { cmd: '/resume', desc: 'Lanjutkan task yang belum selesai (dari journal)' },
        { cmd: '/retry', desc: 'Ulangi instruksi terakhir' },
        { cmd: '/stop', desc: 'Hentikan task di langkah berikutnya' },
        { cmd: '/setup', desc: 'Config sync + login github/vercel' },
        { cmd: '/update', desc: 'Update k dari repo (git pull)' },
        { cmd: '/auth', desc: 'Kelola autentikasi & registrasi provider AI (BARU)' },
        { cmd: '/agent', desc: 'Pilih agent ber-role (researcher/coder/reviewer)' },
        { cmd: '/mode', desc: 'Mode approval: safe | wellwell | yolo' },
        { cmd: '/status', desc: 'Status lengkap sesi: model, provider, cwd, mode, ctx, thread' },
        { cmd: '/route', desc: 'Auto-routing ke squad: on | off | test <task>' },
        { cmd: '/plan <task>', desc: 'Lihat rencana dekomposisi task (dry-run, tanpa eksekusi)' },
        { cmd: '/squad <task>', desc: 'Jalankan task pakai multi-agent (plan + eksekusi)' },
        { cmd: '/clear', desc: 'Bersihkan percakapan saat ini (buat thread baru)' },
        { cmd: '/history', desc: 'Lihat riwayat percakapan di sesi ini' },
        { cmd: '/save', desc: 'Simpan percakapan saat ini dengan judul' },
        { cmd: '/load', desc: 'Muat percakapan lama dari database' },
        { cmd: '/reset', desc: 'Reset sesi ke kondisi awal (buat thread baru)' },
        { cmd: '/rollback', desc: 'Restore file ke snapshot sebelumnya' },
        { cmd: '/replan', desc: 'Susun ulang rencana buat instruksi terakhir' }
      ];
      commands.forEach(c => {
        printBlock(`${c.cmd.padEnd(12)} — ${c.desc}`, 2);
      });
      continue;
    }

    // /plan <task> — dry-run: tampilkan rencana dekomposisi TANPA eksekusi
    if (instruction.toLowerCase().startsWith('/plan')) {
      const taskText = instruction.split(' ').slice(1).join(' ').trim();
      if (!taskText) {
        print('warn', 'Pakai: /plan <task>  — contoh: /plan riset cara kerja X lalu bikin kodenya');
        continue;
      }
      print('info', 'Membuat rencana (dry-run, tanpa eksekusi)...');
      const p = await plan(taskText, askWithFallback);
      if (!p.ok) {
        print('warn', 'Gagal membuat rencana valid:');
        p.problems.forEach(pr => printBlock(`• ${pr}`, 2));
        continue;
      }
      if (p.tasks.length === 0) {
        print('info', 'Task ini dianggap obrolan, bukan pekerjaan multi-agent.');
        continue;
      }
      print('info', `Rencana (${p.tasks.length} task, ${p.attempts}x percobaan):`);
      const waves = topologicalWaves(p.tasks);
      waves.forEach((wave, wi) => {
        printBlock(`Wave ${wi + 1}:`, 2);
        wave.forEach(t => {
          const dep = t.dependsOn != null ? `  (setelah task ${t.dependsOn})` : '';
          printBlock(`  [${t.id}] ${t.role}: ${t.brief}${dep}`, 4);
        });
      });
      print('info', 'Untuk eksekusi: /squad <task yang sama>');
      continue;
    }

    // /squad <task> — plan + eksekusi multi-agent
    if (instruction.toLowerCase().startsWith('/squad')) {
      const taskText = instruction.split(' ').slice(1).join(' ').trim();
      if (!taskText) {
        print('warn', 'Pakai: /squad <task>  — contoh: /squad riset cara kerja X lalu bikin kodenya');
        continue;
      }

      logStep({ threadId, role: 'user', content: `[SQUAD] ${taskText}` });
      print('info', 'Menganalisis task & menyusun rencana squad...');

      // Gerbang review: susun rencana -> tampilkan -> minta izin -> baru eksekusi.
      // User bisa minta susun ulang sampai MAX_REPLANS kali.
      let p = null;
      let decision = 'cancel';
      let replans = 0;
      for (;;) {
        p = await plan(taskText, askWithFallback);

        if (!p.ok || p.tasks.length === 0) {
          // Fallback: jalankan task generic langsung (perilaku lama), jangan crash
          print('warn', p.ok
            ? 'Task obrolan — jalankan sebagai task biasa.'
            : `Rencana tidak valid (${p.problems[0] || 'unknown'}) — fallback ke single agent.`);
          decision = 'fallback';
          break;
        }

        decision = await reviewPlan(p.tasks, {
          // Sengaja SATU printBlock per baris: formatPlan ngalahin struktur
          // indentasi, dan wrap() di printBlock ngeratain semua indent. Kalau
          // digabung, "boleh: read, list_dir..." nempel ke brief.
          print: (s) => (s === '' ? blank() : printBlock(s, 2)),
          ask,
          planAttempts: p.attempts,
        });

        if (decision !== 'replan') break;
        replans++;
        if (replans >= MAX_REPLANS) {
          print('warn', `Sudah ${replans}x minta susun ulang — berhenti biar gak muter.`);
          decision = 'cancel';
          break;
        }
        print('info', `Menyusun ulang rencana (${replans}/${MAX_REPLANS})...`);
      }

      if (decision === 'cancel') {
        print('info', 'Rencana dibatalkan — tidak ada yang dieksekusi.');
        continue;
      }
      if (decision === 'fallback') {
        await withBusy(() => runInstruction(taskText, agentMd, availableTools, threadId, stats, trackProvider, trackAction, isDangerous, askApproval, askUser));
        continue;
      }

      sep();
      print('info', 'Rencana disetujui — mulai eksekusi.');

      const squadState = createSquadUiState({ task: taskText, waves: p.tasks ? [p.tasks] : [] });
      const inkMode = shouldUseInk();
      let inkInstance = null;
      const onEvent = event => {
        applySquadEvent(squadState, event);
        if (inkInstance?.rerender) inkInstance.rerender(squadState);
        else if (!inkMode) {
          // Plain fallback hanya menampilkan event penting supaya output gak spam.
          if (event.type === 'agent_error') print('error', `${event.role}: ${event.error}`);
          if (event.type === 'agent_done') print('info', `${event.role} selesai (evidence: ${event.evidence})`);
        }
      };
      if (inkMode) inkInstance = startInkSquadUi(squadState);
      const exec = await withBusy(() => executePlan(p, {
        originalInstruction: taskText,
        agentMd, availableTools, threadId,
        stats, trackProvider, trackAction, isDangerous, askApproval,
      }, { onEvent }));
      if (inkInstance?.unmount) inkInstance.unmount();

      sep();
      print('done', 'Ringkasan akhir squad:');
      printBlock(exec.finalSummary);
      blank();
      logStep({ threadId, role: 'assistant', content: exec.finalSummary, actionType: 'done', approved: true });
      continue;
    }

    // /clear - clear current conversation thread (close current thread and start new one)
    if (instruction.toLowerCase() === '/clear') {
      print('info', 'Membersihkan percakapan saat ini...');
      const newThreadId = createThread();
      print('info', `Thread #${newThreadId} dibuat untuk sesi ini.`);
      threadId = newThreadId;
      printSystemMessage(`Percakapan direset. Silakan mulai percakapan baru.`);
      continue;
    }

    // /history - show session history from DB
    if (instruction.toLowerCase() === '/history') {
      const history = getRecentConversation(threadId, 50); // M81: 50 pesan TERAKHIR (sebelumnya ambil 50 PERTAMA)

      if (history.length === 0) {
        print('info', 'Tidak ada riwayat percakapan di sesi ini.');
      } else {
        print('info', `Menampilkan ${history.length} item riwayat dari thread #${threadId}:`);
        history.forEach((entry) => {
          if (entry.role === 'user') {
            printUserMessage(entry.content);
          } else if (entry.role === 'assistant') {
            printAssistantMessage(entry.content);
          }
        });
      }
      continue;
    }

    // /save - save conversation to DB as named conversation
    if (instruction.toLowerCase() === '/save') {
      const { updateThreadTitle } = await import('./db.ts');
      const title = await ask('  Masukkan judul untuk menyimpan percakapan ini: ');
      if (!title.trim()) {
        print('info', 'Judul kosong, percakapan tidak disimpan.');
        continue;
      }
      updateThreadTitle(threadId, title.trim());
      print('info', `Percakapan disimpan dengan judul: "${title.trim()}"`);
      continue;
    }

    // /load - load conversation from DB (list and select)
    if (instruction.toLowerCase() === '/load') {
      const { getAllThreads } = await import('./db.ts');
      const threads = getAllThreads(10); // Get last 10 threads

      if (threads.length === 0) {
        print('info', 'Tidak ada percakapan tersimpan.');
        continue;
      }

      print('info', 'Percakapan tersimpan:');
      threads.forEach((thread, index) => {
        const date = new Date(thread.updated_at).toLocaleString();
        printBlock(`${index + 1}. [${thread.id}] ${thread.title || 'Untitled Conversation'} (${date})`, 2);
      });

      const selection = await ask('  Pilih nomor percakapan untuk dimuat (atau kosongkan untuk batal): ');
      const num = parseInt(selection);

      if (isNaN(num) || num < 1 || num > threads.length) {
        print('info', 'Pilihan tidak valid, batal.');
        continue;
      }

      const selectedThread = threads[num - 1];
      print('info', `Memuat percakapan: "${selectedThread.title || 'Untitled'}" (ID: ${selectedThread.id})`);

      const history = getConversation(selectedThread.id, 20); // Get last 20 messages
      print('info', `Menampilkan ${history.length} pesan terakhir:`);
      history.forEach((entry) => {
        if (entry.role === 'user') {
          printUserMessage(entry.content);
        } else if (entry.role === 'assistant') {
          printAssistantMessage(entry.content);
        }
      });
      continue;
    }

    // /reset - reset session to initial state
    if (instruction.toLowerCase() === '/reset') {
      print('info', 'Sesi direset. Thread percakapan lama ditutup, membuat thread baru...');
      const newThreadId = createThread();
      print('info', `Thread #${newThreadId} dibuat untuk sesi ini.`);
      threadId = newThreadId;
      printSystemMessage(`k aktif — /help buat daftar command.`);
      continue;
    }

    // /resume — M110: lanjutkan task yang belum selesai (manual)
    if (instruction.toLowerCase().startsWith('/resume')) {
      const { listTaskFiles, taskSummaryFromJournal } = await import('./task-journal.ts');
      const { planResume, buildResumeInstruction } = await import('./experimental/task-resume.js');
      const pending = listTaskFiles()
        .map(f => ({ file: f, summary: taskSummaryFromJournal(f) }))
        .filter(x => x.summary && !x.summary.terminal && x.summary.actions >= 1)
        .sort((a, b) => new Date(b.summary.updatedAt || 0).getTime() - new Date(a.summary.updatedAt || 0).getTime())
        .slice(0, 5);
      if (pending.length === 0) {
        print('info', 'Tidak ada task yang bisa di-resume.');
        continue;
      }
      print('info', 'Task belum selesai:');
      pending.forEach((p, i) => printBlock(`${i + 1}. ${(p.summary.goal || '-').slice(0, 60)} — ${p.summary.actions} aksi (${p.summary.taskId})`, 2));
      const pick = await ask('  Pilih nomor (kosongkan untuk batal): ');
      const n = parseInt(pick, 10);
      if (!n || n < 1 || n > pending.length) { print('info', 'Dibatalkan.'); continue; }
      const planR = planResume(pending[n - 1].file);
      if (!planR.canResume) { print('warn', planR.reason); continue; }
      const resumeInstruction = buildResumeInstruction(planR);
      logStep({ threadId, role: 'user', content: `[RESUME] ${planR.goal}` });
      if (shell) shell.api.setBusy(true);
      try {
        await withBusy(() => runInstruction(resumeInstruction, agentMd, availableTools, threadId, stats, trackProvider, trackAction, isDangerous, askApproval, askUser));
      } finally {
        if (shell) shell.api.setBusy(false);
        updateCtxIndicator(threadId);
      }
      continue;
    }

    // /retry — M110: ulangi instruksi terakhir di thread ini
    if (instruction.toLowerCase().startsWith('/retry')) {
      const recent = getRecentConversation(threadId, 30);
      const lastUser = [...recent].reverse().find(h => h.role === 'user' && typeof h.content === 'string' && !h.content.startsWith('/'));
      if (!lastUser) { print('warn', 'Belum ada instruksi user buat diulang.'); continue; }
      print('info', `Mengulang: ${String(lastUser.content).slice(0, 80)}`);
      if (shell) shell.api.setBusy(true);
      try {
        await withBusy(() => runInstruction(lastUser.content, agentMd, availableTools, threadId, stats, trackProvider, trackAction, isDangerous, askApproval, askUser));
      } finally {
        if (shell) shell.api.setBusy(false);
        updateCtxIndicator(threadId);
      }
      continue;
    }

    // /replan — M110: susun ulang rencana buat instruksi terakhir
    if (instruction.toLowerCase().startsWith('/replan')) {
      const recent = getRecentConversation(threadId, 30);
      const lastUser = [...recent].reverse().find(h => h.role === 'user' && typeof h.content === 'string' && !h.content.startsWith('/'));
      if (!lastUser) { print('warn', 'Belum ada instruksi buat di-replan.'); continue; }
      print('info', `Menyusun ulang rencana: ${String(lastUser.content).slice(0, 80)}`);
      const p = await plan(lastUser.content, askWithFallback);
      if (!p.ok) {
        print('warn', 'Gagal membuat rencana valid:');
        p.problems.forEach(pr => printBlock(`• ${pr}`, 2));
        continue;
      }
      if (p.tasks.length === 0) { print('info', 'Task ini dianggap obrolan, bukan pekerjaan multi-agent.'); continue; }
      print('info', `Rencana (${p.tasks.length} task, ${p.attempts}x percobaan):`);
      p.tasks.forEach(t => printBlock(`[${t.id}] ${t.role}: ${t.brief}`, 2));
      continue;
    }

    // /stop — M110: hentikan task yang sedang jalan di langkah berikutnya
    if (instruction.toLowerCase() === '/stop') {
      const { requestStop } = await import('./run-task.ts');
      requestStop();
      print('info', 'Sinyal stop dikirim — task berhenti di langkah berikutnya.');
      continue;
    }

    // Unknown /command
    if (instruction.startsWith('/')) {
      print('warn', `Command tidak dikenal: "${instruction}".`);
      print('info', 'Ketik /help untuk daftar perintah.');
      continue;
    }

    const intent = await classifyIntent(instruction, askWithFallback);
    dbg('Intent:', intent);

    if (intent === 'casual') {
      // M105: cetak pesan user DULU (sebelum stream) — sebelumnya user line
      // dicetak SETELAH endStream, jadi reply muncul di atas "> pesan user".
      if (shell) print('user', instruction);
      const response = await runCasual(instruction, getRecentConversation(threadId, 10), stats, trackProvider, trackAction);
      logStep({ threadId, role: 'user', content: instruction });
      logStep({ threadId, role: 'assistant', content: response });
      
      // M80h + M105: streaming sudah nge-print reply ke shell (streamChunk);
      // endStream commit jadi baris. JANGAN printAssistantReply lagi — streamSink
      // bakal nge-stream teks yang sama → reply dobel.
      if (shell) {
        shell.api.endStream();
      } else {
        process.stdout.write(`> ${instruction}\n`);
        process.stdout.write(`k: ${response}\n`);
      }
      updateCtxIndicator(threadId);
    }
    else if (intent === 'hybrid') {
      if (shell) print('user', instruction);
      const response = await runCasual(instruction, [], stats, trackProvider, trackAction);
      logStep({ threadId, role: 'user', content: instruction });
      logStep({ threadId, role: 'assistant', content: response });
      
      // M80h + M105: sama seperti casual — stream sudah nge-print; jangan dobel.
      if (shell) {
        shell.api.endStream();
      } else {
        process.stdout.write(`> ${instruction}\n`);
        process.stdout.write(`k: ${response}\n`);
      }
      const cont = await ask('  Mau lanjut eksekusi task? (y/n): ');
      if (cont.trim().toLowerCase() === 'y') {
        await withBusy(() => runInstruction(instruction, agentMd, availableTools, threadId, stats, trackProvider, trackAction, isDangerous, askApproval, askUser));
      }
      updateCtxIndicator(threadId);
    }
    else {
      logStep({ threadId, role: 'user', content: instruction });

      // TUI: Show processing animation sebelum task start
      if (shell) shell.api.setBusy(true);
      else process.stdout.write('memproses task...\n');
      if (shell) shell.api.setStatus('bekerja...');

      try {
        await withBusy(() => runInstruction(instruction, agentMd, availableTools, threadId, stats, trackProvider, trackAction, isDangerous, askApproval, askUser));
      } finally {
        if (shell) shell.api.setBusy(false);
        updateCtxIndicator(threadId);
        // M73 (WS-1): evolve pass jalan saat agent idle — memory "grow" tanpa
        // perlu perintah manual. Best-effort: kalau gagal, task tetep sukses.
        // M79: bisa dimatikan lewat /setup sync auto off (default ON utk local).
        const { readSyncConfig } = await import('./core/memory-sync-config.ts');
        const syncCfg = readSyncConfig();
        if (syncCfg.auto || syncCfg.mode === 'local') await runEvolveIfIdle();
        // M79 hybrid: mode cloud + auto → push bundle ke remote setelah evolve.
        if (syncCfg.mode === 'cloud' && syncCfg.auto) {
          try {
            const exec = await import('./core/memory-sync-exec.ts');
            const r = syncCfg.transport === 'git'
              ? exec.pushBundle(syncCfg)
              : await exec.pushBundleHttp(syncCfg);
            if (r.ok && shell && r.detail) print('info', `Sync: ${r.detail}`);
          } catch { /* sync best-effort */ }
        }
      }
    }
  }
}

/**
 * M75 — bikin analyzer batch dari provider LLM aktif. Return undefined kalau
 * LLM ga bisa dipakai (tanpa provider / tanpa API key) → evolve pakai
 * heuristics. Dipakai HANYA kalau user minta `--smart` (biaya API != 0).
 */
async function createBatchAnalyzer() {
  try {
    const { askWithFallback } = await import('./providers.ts');
    const { createLlmAnalyzer } = await import('./core/memory-analyzer.ts');
    // Cek ada provider aktif yang punya API key (kalau ga ada, LLM ga bisa
    // dipanggil → pakai heuristics).
    const { loadProviders } = await import('./providers-registry.ts');
    const providers = loadProviders();
    const anyKey = providers.some((p) => p.active && p.apiKey);
    if (!anyKey) return undefined;
    const perNote = createLlmAnalyzer((sys, usr) => askWithFallback(sys, usr));
    return async (batch) => {
      // Panggil analyzer per-note, tapi gabung hasilnya jadi SATU hasil batch.
      const links = [];
      const supersedes = [];
      for (const { note, candidates } of batch) {
        if (candidates.length === 0) continue;
        try {
          const r = await perNote(note, candidates);
          for (const l of r.links ?? []) links.push({ fromId: note.id, ...l });
          for (const s of r.supersedes ?? []) supersedes.push({ fromId: note.id, toId: s });
        } catch { /* note ini dilewati, fallback heuristics */ }
      }
      return { links, supersedes };
    };
  } catch {
    return undefined;
  }
}

/**
 * M73 (WS-1) — evolve pass saat idle. Proses antrian memory: link note baru
 * ke note lama, resolve kontradiksi (updates), decay episode basi.
 * Kalau antrian kosong, cukup decay ringan. Semua best-effort.
 */
async function runEvolveIfIdle() {
  try {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const os = await import('node:os');
    const home = process.env.HOME || os.homedir();
    const dir = path.join(home, '.kian_data');
    const dbPath = path.join(dir, 'memory.db');
    if (!fs.existsSync(dbPath)) return;
    const { openMemoryDb, notesDir, queueSize } = await import('./core/memory-graph.ts');
    const { evolvePass } = await import('./core/memory-evolve.ts');
    const db = openMemoryDb(dbPath);
    const pending = queueSize(db);
    if (pending === 0) {
      // tetap decay episode basi walau antrian kosong
      await evolvePass(db, notesDir(dir));
      return;
    }
    // M75: analyzer LLM itu OPT-IN. Default = heuristics (keyword overlap +
    // deteksi konflik) → ZERO API call, ZERO biaya, link kurang tajam tapi
    // jalan. LLM cuma dipakai kalau lo panggil `/memory evolve --smart`.
    const r = await evolvePass(db, notesDir(dir));
    if (shell && (r.linked > 0 || r.superseded > 0)) {
      shell.api.setState({ evolveQueue: queueSize(db) });
      print('info', `Evolve: ${r.linked} link, ${r.superseded} superseded, ${r.decayed} meluruh.`);
    }
    if (shell) shell.api.setState({ evolveQueue: queueSize(db) });
  } catch {
    // best-effort
  }
}

/**
 * M69 — update indikator ctx% di shell dari ukuran history thread.
 * Asumsi context window efektif 32k token (aman utk chat+task split);
 * clamp 0–100. Kalau history gagal dibaca, indikator dibiarkan saja.
 */
function updateCtxIndicator(threadId) {
  if (!shell) return;
  import('./context-compaction.js')
    .then(async ({ estimateTokens }) => {
      const { getRecentConversation } = await import('./db.ts');
      const history = getRecentConversation(threadId, 200);
      const chars = history
        .map((h) => (typeof h.content === 'string' ? h.content : JSON.stringify(h.content ?? '')))
        .join('\n');
      const used = estimateTokens(chars);
      // M96 — context window diambil dari /models provider (fallback 32k).
      let limit = 32000;
      try {
        const { loadProviders } = await import('./providers-registry.ts');
        const primary = getModelPrimary();
        const p = loadProviders().find((x) => x.name === primary);
        if (p) {
          const { getContextWindow } = await import('./core/context-window.ts');
          limit = await getContextWindow(p.name, p.model);
        }
      } catch { /* fallback 32k */ }
      const pct = Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
      shell.api.setState({ ctxPercent: pct, ctxUsed: used, ctxLimit: limit });
    })
    .catch(() => {
      // silent — indikator bukan fitur kritis
    });
}


// M80 — update label model di shell status bar + prompt, dipanggil /model.
// M80c: WarpBar render `provider || model` — kalau cuma `model` yang di-push,
// prompt keliatan stuck. Update KEDUANYA biar semua bar konsisten.
function updateModelLabel(label) {
  if (!shell || !label) return;
  // Label = "PROVIDER (key) · model-id". Provider key diambil dari label
  // supaya state.provider tetap machine-readable (dipakai picker "← dipakai").
  const providerKey = label.match(/\(([^)]+)\)/)?.[1] ?? '';
  shell.api.setState({ model: label, provider: providerKey || label });
}

// M80e — label "bar": primary selalu tampil; kalau provider yang AKTIF
// menjawab beda dari primary → tampilkan "primary (via active)".
function activeLabel(activeName) {
  const cur = getModelPrimary();
  const primary = PROVIDER_NAMES.find((p) => p.key === cur)?.label ?? cur;
  if (!activeName) return primary;
  const active = activeName.toUpperCase();
  return primary.toLowerCase().startsWith(active.toLowerCase())
    ? primary
    : `${primary} (via ${active})`;
}
// M80b — hook failover: provider yang benar-benar menjawab → bar real-time.
function wireProviderHook() {
  import('./providers.ts').then(({ onActiveProviderChange, getModelPrimary, PROVIDER_NAMES }) => {
    onActiveProviderChange.fn = (activeName) => {
      if (!shell) return;
      const lbl = activeLabel(activeName);
      shell.api.setState({ model: lbl, provider: lbl });
    };
  }).catch(() => {});
}
wireProviderHook();

export { startREPL, sessionAllowed, updateModelLabel };