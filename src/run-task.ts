// src/run-task.js — Handler loop agen otonom (ReAct)

import fs from 'fs';
import path from 'path';
import { askWithFallback, fallbackState } from './providers.ts';
import { planStepWithRetry, buildHistoryText } from './plan.ts';
import { showDiff } from './diff.js';
import { logStep, saveDecision, getRecentDecisions, saveSnapshot } from './db.ts';
import { executeBash } from './core/execution/bash.ts';
import { executeSafeMutation, executeDestructive, lintWrittenFile } from './core/execution/files.ts';
import { executeSearch, executeFetch } from './core/execution/web.ts';
import { executeMcp } from './core/execution/mcp.ts';
import { isUnknownMcpToolError, refreshMcpPoolOnce, mcpToolNames } from './core/mcp-tools.ts';
import { discoverTools } from '../mcp/client.js';
import { filterToolsForAgent } from './agents.js';
import { focusWebText } from './web-fetch.js';
import { verifyAction } from './verifier.ts';
import { print, printBlock, sep, blank, actionIndicator } from './ui.js';
import { readFileSafe, readFileRange, listDirSafe, isSafePath } from './utils/fs.js';
import { inspectTarget, describeTarget, rejectReason, rejectWriteReason } from './file-ops.ts';
import { preflightEnvironment } from './environment.js';
import { executeDelegate } from './core/execution/delegate.ts';
import { allCompleted, type TaskState } from './task-state.ts';
import { contractBlocksCompletion, type TaskContract } from './task-contract.ts';
import { TASK_STATUS } from './task-journal.ts';
import { decideBashRecovery, recoveryHint } from './core/execution/recovery.ts';
import { detectTestRunner, buildTestCommand, parseTestOutput } from './test-orchestrator.js';
import { runReview } from './review-engine.ts';
import { wrapUntrusted } from './prompt-shield.js';
import { readEnv } from './env.js';
import { packetFromHistory, buildEvidenceFallback, compactResearchContext } from './optional/research.js';

const DEBUG = process.argv.includes('--debug');
const dbg = (...args: unknown[]) => { if (DEBUG) console.log('[DEBUG:task]', ...args); };

// M110: sinyal stop dari /stop — dicek di awal tiap iterasi loop.
let _stopRequested = false;
export function requestStop(): void { _stopRequested = true; }
export function clearStop(): void { _stopRequested = false; }

/** Evidence mapping lives in src/core/evidence.ts. */
import { evidenceForContract } from './core/evidence.ts';
import { createTaskContext } from './core/task-context.ts';
import { discoverWorkspaceRoot, getWorkspaceRoot, resolveWorkspacePath } from './core/workspace.ts';
import { createTaskRuntimeConfig } from './core/task-config.ts';
import { checkAllowedAction } from './core/action-policy.ts';
import { executeRead, executeListDir } from './core/execution/read.ts';
import { getPlugin } from './core/plugins.ts';
import { globFiles } from './core/execution/glob.ts';
import { grepFiles } from './core/execution/grep.ts';
import { formatTodoList, todoSummary } from './core/todo-list.ts';
import { executeRemember } from './core/execution/memory.ts';
import { buildBashHistory, formatBashOutput } from './core/bash-actions.ts';
import { buildMutationPlan, buildMutationHistory } from './core/file-mutation.ts';
import { buildEditHistory, buildDestructiveHistory, buildMcpHistory, buildChatHistory, buildRememberHistory, buildReadHistory, buildListHistory, buildDelegateHistory } from './core/action-results.ts';
import { buildEditPlan, buildDestructivePlan, destructiveVerb, formatDestructivePreview } from './core/file-execution.ts';
import { buildDelegateRequest, buildMcpRequest, buildSearchRecord, buildFetchRecord, normalizeDelegateError } from './core/external-actions.ts';
import { collectUrls, chooseOfficialUrl, buildForcedResearchPrompt } from './core/web-planning.ts';
import { historyError, historyCondition, historyNote } from './core/history-actions.ts';
import { evaluateCompletion } from './core/completion-gate.ts';
export { evidenceForContract };

// ── Tipe kontrak runTask ─────────────────────────────────────────────────────
// Bentuk tool MCP yang dipakai planner & executor (sama dengan plan.ts).
export interface TaskTool {
  name: string;
  description?: string;
  inputSchema?: {
    properties?: Record<string, { description?: string; type?: string }>;
    required?: string[];
  };
  [key: string]: unknown;
}

/** Statistik sesi dari core/repl-session.ts. */
export interface TaskStats {
  tasks: number;
  [key: string]: unknown;
}

/** Config agent ber-role (src/agents.js); null = generic. */
interface RunTaskAgentConfig {
  name: string;
  actions?: string[];
  environment?: unknown;
  [key: string]: unknown;
}

/** Kontrak askApproval dari core/repl-session.ts. */
export type ApprovalAskFn = (
  what: string,
  opts?: { forceAsk?: boolean }
) => Promise<{ approved: boolean; condition?: string }>;

/**
 * Jalankan agentic otonom loop
 */
export async function runTask(
  instruction: string,
  agentMd: string | null,
  availableTools: TaskTool[],
  threadId: number | null,
  stats: TaskStats | null,
  trackProvider: ((provider: string | null) => void) | null,
  trackAction: ((action: string) => void) | null,
  isDangerous: (command: string) => boolean,
  askApproval: ApprovalAskFn,
  agentConfig: RunTaskAgentConfig | null = null,
  askUser?: (question: string, options?: string[]) => Promise<string>
): Promise<string> {
  discoverWorkspaceRoot(process.cwd(), { preferStart: true });
  _stopRequested = false; // M110: reset sinyal stop tiap task baru
  if (stats) stats.tasks++;
  // Core task context owns history, contract, and journal persistence.
  const taskContext = createTaskContext({
    instruction,
    agentConfig,
    threadId,
    journalEnabled: readEnv('JOURNAL') !== '0',
    workspaceRoot: getWorkspaceRoot(),
  } as any);
  const { history, contract, journal, journalLog, pushHistory } = taskContext;
  // `null as TaskState | null` — checklist M44 belum pernah diisi runtime (guard
  // defensif), tapi jangan biarkan CFA mementalkan tipenya jadi never.
  let taskState: TaskState | null = null as TaskState | null;
  const contractResults = new Map<string, { id: string; status: string; evidence?: string }>();
  let lastTarget: string | null = null;
  // M82: memory yang masuk prompt = decisions + learning + note memory graph
  // (M73). Sebelumnya cuma decisions; learning dibuang dan note graph cuma
  // kebaca lewat /memory. Fallback ke getRecentDecisions kalau kosong/gagal.
  let recentMemory: Array<{ key?: string; value?: string }> = getRecentDecisions(5);
  try {
    const { loadTaskMemory } = await import('./core/task-memory.ts');
    const merged = await loadTaskMemory(instruction, { limit: 5 });
    if (merged.length > 0) recentMemory = merged;
  } catch {
    // biarkan pakai getRecentDecisions
  }
  let webSearchCount = 0;
  // M91: checklist langkah kerja task ini (action `todo`).
  let todoItems: Array<{ text: string; done: boolean }> = [];

  // --- Konfigurasi agent (null = generic, perilaku lama persis) ---
  if (agentConfig?.environment) {
    const preflight = await preflightEnvironment(agentConfig.environment);
    if (preflight.status === 'blocked') {
      const reason = preflight.missing.map((x: any) => `${x.type}:${x.name || x.path}`).join(', ');
      print('blocked', `Environment agent "${agentConfig.name}" belum siap: ${reason}`);
      return `Task diblokir: environment ${agentConfig.name} belum siap (${reason}).`;
    }
    if (preflight.status === 'degraded') {
      print('warn', `Environment agent "${agentConfig.name}" degraded: ${preflight.optionalMissing.map(x => `${x.type}:${x.name || x.path}`).join(', ')}`);
    }
  }
  const runtimeConfig = createTaskRuntimeConfig({ agentConfig, agentMd, availableTools, contract } as any) as any;
  const { maxLoops, budget, allowedActions } = runtimeConfig;
  let toolsForAgent = runtimeConfig.toolsForAgent;
  let systemPromptOverride = runtimeConfig.systemPromptOverride;
  if (contract.acceptance.length > 0) {
    print('info', `Kontrak task: ${contract.acceptance.length} kriteria (risk: ${contract.risk})`);
  }
  let blockedCount = 0;
  // M110: guard loop buntu (bukan batas loop) — action yang SAMA berturut-turut
  // tanpa progres. Pengganti batas 25 langkah: agent bebas kerja selama
  // action-nya beda/progres; kalau ngulang action identik 5x → berhenti.
  let stuckSig = '';
  let stuckCount = 0;
  const STUCK_LIMIT = 5;
  let loopStopReason: string | null = null;
  // M50: hitung kegagalan berturut-turut untuk kebijakan recovery.
  let consecutiveFailures = 0;
  // M101: hitung ACTION: chat beruntun tanpa aksi teknis — guard anti-loop.
  let chatOnlySteps = 0;

  dbg('=== Task Start ===');
  dbg('Instruction:', instruction);
  dbg('agent:', agentConfig ? `${agentConfig.name} (maxLoops=${maxLoops}, actions=${allowedActions.join('|')}, tools=${toolsForAgent.length})` : 'generic');
  dbg('agentMd:', agentMd ? `loaded (${agentMd.length} chars)` : 'not found');
  dbg('recentMemory:', recentMemory.length, 'entries');
  dbg('availableTools:', toolsForAgent?.map((t: any) => t.name) || []);

  for (let i = 1; i <= maxLoops; i++) {
    // M110: tanpa batas loop → compact history in-memory berkala biar gak
    // kebablasan (entry lama dipangkas; action/verified tetap utuh).
    if (i > 1 && i % 10 === 0) {
      try {
        const { shrinkHistory } = await import('./context-compaction.js');
        const shrank = shrinkHistory(history, { keepRecent: 30, maxFieldChars: 300 });
        if (shrank > 0) dbg(`shrinkHistory: ${shrank} field dipangkas (langkah ${i})`);
      } catch { /* best-effort */ }
    }
    // M110: /stop → berhenti di langkah berikutnya (bukan di tengah aksi).
    if (_stopRequested) {
      _stopRequested = false;
      const stopMsg = 'Task dihentikan oleh user (/stop).';
      print('stop', stopMsg);
      journalLog({ type: 'status', status: TASK_STATUS.CANCELLED, reason: 'user stop' });
      if (threadId) logStep({ threadId, role: 'assistant', content: stopMsg, actionType: 'stop', reasoning: 'user /stop', verified: false });
      return stopMsg;
    }
    const fileSnapshot = readFileSafe(lastTarget);
    dbg(`--- Loop ${i} ---`);
    dbg('fileSnapshot:', fileSnapshot.slice(0, 100) + (fileSnapshot.length > 100 ? '...' : ''));

    // Retry di sini, bukan biarin throw matiin task. Model gratisan kadang
    // balas teks biasa; satu balasan jelek dulu = seluruh task mati.
    const sr = await planStepWithRetry(askWithFallback, { instruction, fileSnapshot, history, agentMd, recentMemory, availableTools: toolsForAgent, webSearchCount, systemPromptOverride }, {
      maxAttempts: 3,
      onRetry: (n, max, msg) => {
        print('info', `Balasan model gak keparse (percobaan ${n}/${max}) — minta ulang dengan koreksi...`);
        dbg('retry karena:', msg.split('\n')[0]);
      },
    });

    if (!sr.ok) {
      // Habis 3 percobaan masih sampah. JANGAN throw — kasih hasil apa adanya
      // biar user tau kenapa, dan progress sebelumnya gak hilang.
      print('error', `Model gagal balas format yang benar setelah ${sr.attempts}x percobaan.`);
      printBlock(String(sr.lastError || '').split('\n')[0], 2);
      const hasEvidence = history.some(h => h.action === 'web_search' || h.action === 'web_fetch');
      const fallbackSummary = hasEvidence
        ? buildEvidenceFallback(instruction, history)
        : history.length > 0
          ? `Task berhenti: model tidak balas format yang benar.\n\nYang sudah dikerjakan (${history.length} langkah):\n${buildHistoryText(history)}`
          : 'Task gagal: model tidak balas format yang benar sejak langkah pertama.';
      if (hasEvidence) {
        print('info', 'Provider/format gagal — jawaban disusun langsung dari evidence riset (tanpa LLM).');
      }
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: fallbackSummary, actionType: 'done', detail: { stopped: 'llm-format-failure', attempts: sr.attempts } });
      }
      return fallbackSummary;
    }

    let step = sr.step;
    // M110: guard loop buntu — action identik berturut-turut tanpa progres.
    {
      const sig = JSON.stringify([
        step.action, step.target || '', step.command || '', step.tool || '', step.sub || '',
        step.offset ?? '', step.limit ?? '', step.question || '', step.pattern || '', step.title || '',
        Array.isArray(step.todos) ? step.todos.map((t) => `${t.done ? 1 : 0}${t.text}`).join(';') : '',
      ]);
      if (sig === stuckSig) stuckCount++;
      else { stuckSig = sig; stuckCount = 1; }
      if (stuckCount >= STUCK_LIMIT) {
        loopStopReason = `action "${step.action}" diulang ${stuckCount}x berturut-turut tanpa progres`;
        break;
      }
    }
    // Guard praktis: kalau model mengulang web_search setelah dua pencarian,
    // jangan buang kuota dengan query identik. Ambil URL terbaik dari hasil yang
    // sudah ada dan fetch isinya. Ini fallback fleksibel, bukan kewajiban
    // web_fetch di setiap riset.
    if (step.action === 'web_search' && webSearchCount >= 2) {
      const candidates = history
        .filter(h => h.action === 'web_search')
        .flatMap(h => String(h.summary || '').match(/https?:\/\/[^\s)]+/g) || []);
      const official = candidates.find(u => /bmkg\.go\.id|\.gov\.|\.go\.id\//i.test(u));
      const chosen = official || candidates[0];
      if (chosen) {
        print('info', `Search diulang — ambil isi sumber yang sudah ditemukan: ${chosen}`);
        step = { action: 'web_fetch', url: chosen, reasoning: step.reasoning };
      }
    }
    if (sr.attempts > 1) dbg(`step berhasil setelah ${sr.attempts} percobaan`);
    
    if (trackProvider) trackProvider(fallbackState.lastProvider);
    if (trackAction) trackAction(step.action);

    dbg('Parsed step:', JSON.stringify({ action: step.action, target: step.target, tool: step.tool }).replace(/undefined/g, '-'));

    // --- WHITELIST AGENT: tolak aksi di luar kapasitas role ini ---
    const actionPolicy = checkAllowedAction(agentConfig, step.action);
    if (!actionPolicy.allowed) {
      blockedCount++;
      print('blocked', actionPolicy.reason);
      pushHistory({
        action: 'user_condition',
        condition: actionPolicy.reason
      });
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `Blocked disallowed action ${step.action} for agent ${agentConfig!.name}`, actionType: 'blocked', reasoning: step.reasoning, approved: false });
      }
      if (blockedCount >= 3) {
        const msg = `Agent "${agentConfig!.name}" terus memilih aksi terlarang (${blockedCount}x) — task dihentikan.`;
        print('stop', msg);
        blank();
        return msg;
      }
      continue;
    }

    // --- DONE ---
    if (step.action === 'done') {
      // M44: cek internal checklist dulu sebelum terima done
      if (taskState && !allCompleted(taskState)) {
        const pending = taskState.items.filter(i => i.status === 'pending').map(i => i.description).join(', ');
        print('blocked', `Belum boleh selesai — checklist masih ada yang pending: ${pending}`);
        pushHistory({ action: 'user_condition', condition: `[SISTEM: ACTION done DITOLAK. Checklist belum selesai: ${pending}. Selesaikan semua item dulu.]` });
        continue;
      }
      // M51: test orchestrator gate — kalau contract punya kriteria test dan
      // project punya test runner, jalankan test NYATA sebelum done diterima.
      // Hasilnya di-parse jadi structured result lalu masuk history sebagai bukti.
      const needsTest = contract.acceptance.some(a => /test/i.test(a.text));
      let testResult: { required: boolean; passed: boolean; summary: string; failures: string[]; runner: string } | null = null;
      if (needsTest) {
        const detected = detectTestRunner({ root: getWorkspaceRoot() });
        if (detected) {
          const cmd = buildTestCommand(detected);
          // buildTestCommand bisa balikin null kalau runner tidak dikenal.
          // Dulu hasilnya langsung dieksekusi → agent menjalankan command
          // literal "null" dan test selalu dianggap gagal. Sekarang dilewati.
          if (!cmd) {
            print('warn', `M51: tidak ada command test untuk runner "${detected.runner}" — dilewati.`);
          } else {
          print('info', `M51 test orchestrator: menjalankan ${cmd}`);
          try {
            const result = await executeBash(cmd);
            const parsed = parseTestOutput(result.stdout || '', detected.runner);
            const testVerified = result.code === 0 && parsed.passed;
            testResult = { required: true, passed: testVerified, summary: parsed.summary, failures: parsed.failures, runner: detected.runner };
            journalLog({
              type: 'action', action: 'test', command: cmd,
              verified: testVerified, error: testVerified ? undefined : `test gagal (${parsed.summary})`,
            });
            pushHistory({
              action: 'bash', command: cmd,
              approved: true,
              result: { ok: testVerified, code: result.code, stdout: parsed.summary, stderr: result.stderr || '' },
              verified: testVerified,
              error: testVerified ? undefined : `test gagal: ${parsed.summary}`,
              testResult: parsed,
            });
            if (testVerified) {
              print('verify_ok', `test PASS: ${parsed.summary}`);
            } else {
              print('error', `test FAIL: ${parsed.summary}`);
              parsed.failures.slice(0, 5).forEach(f => printBlock(`  ${f}`, 2));
              systemPromptOverride = `${systemPromptOverride || ''}\n\n[SISTEM TEST: Test project GAGAL: ${parsed.summary}. ${parsed.failures.slice(0, 3).join('; ')}. Perbaiki penyebabnya sebelum ACTION: done.]`;
              continue;
            }
          } catch (err: any) {
            journalLog({ type: 'action', action: 'test', verified: false, error: err.message });
            print('error', `test orchestrator gagal: ${err.message}`);
          }
          }
        }
      }
      // M47: gerbang kontrak. Bukti diambil dari hasil ACTUAL yang sudah tercatat
      // di history (verified:true), bukan dari narasi model.
      const gateResults = evidenceForContract(history, contract);
      contractResults.clear();
      for (const res of gateResults) contractResults.set(res.id, res);
      const review = runReview({ contract, history, summary: step.summary });
      const completionDecision = evaluateCompletion({
        checklist: taskState,
        summary: step.summary,
        history,
        contract,
        evidence: gateResults,
        testResult,
        review,
      } as any);
      if (!completionDecision.approved) {
        print('blocked', `Klaim selesai DITOLAK — ${completionDecision.reason}.`);
        pushHistory({ action: 'user_condition', condition: `[SISTEM: ACTION done DITOLAK: ${completionDecision.reason}. Buktikan dengan aksi nyata sebelum done.]` });
        continue;
      }
      // Completion gate sudah mengevaluasi review; di sini hanya catat hasilnya.
      journalLog({ type: 'note', text: `review: ${review.verdict} — ${review.verifiedActions}/${review.totalActions} aksi terverifikasi` });

      actionIndicator('done');
      print('done', step.summary);
      // M48: catat bukti per kriteria + status terminal ke journal.
      for (const [id, res] of contractResults.entries()) {
        journalLog({ type: 'acceptance', id, status: res.status, evidence: res.evidence });
      }
      journalLog({ type: 'status', status: TASK_STATUS.COMPLETED, summary: step.summary });
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: step.summary, actionType: 'done', reasoning: step.reasoning, approved: true, verified: true });
      } else {
        logStep({ task: instruction, actionType: 'done', detail: null, reasoning: step.reasoning, approved: true, verified: true });
      }
      // M73 (WS-1): reflect pass — task selesai → note episode (jejak langkah).
      // Best-effort, tanpa LLM call. Keputusan penting tetap lewat ACTION: remember.
      try {
        const { autoReflect } = await import('./core/memory-reflect.ts');
        autoReflect({
          instruction,
          summary: step.summary as string,
          steps: (history as Array<{ action?: string; target?: string; verified?: boolean }>)
            .filter((h) => h && h.action)
            .slice(-12)
            .map((h) => ({ action: String(h.action), target: h.target, ok: h.verified !== false })),
          task_id: threadId ? String(threadId) : null,
        });
      } catch { /* memory sidecar ga pernah ngegagalkan task */ }
      blank();
      return step.summary as string;
    }

    // --- CHAT (no step header, no ceremony) ---
    if (step.action === 'chat') {
      chatOnlySteps++;
      const hasTechnical = history.some((h: any) => h && h.action && !['chat', 'user_condition', 'note'].includes(h.action));
      // M101 + M104: chat ke-2 tanpa aksi teknis = obrolan salah rute → stop,
      // dan JANGAN print ulang reply-nya (dulu ke-print dua kali).
      const repeat = chatOnlySteps >= 2 && !hasTechnical;
      if (!repeat) {
        actionIndicator('chat');
        blank();
        printBlock(step.reply);
        blank();
      }
      pushHistory(buildChatHistory(step.reply as string));
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: step.reply, actionType: 'chat', reasoning: step.reasoning });
      }
      if (repeat) return step.reply as string;
      continue;
    }

    // Untuk semua action teknis — baru tampilkan header
    blank();
    sep();
    print('step', Number.isFinite(maxLoops) ? `${i} / ${maxLoops}` : `${i}`);
    sep();
    print('provider', fallbackState.lastProvider);
    print('reasoning', step.reasoning);

    // --- READ ---
    if (step.action === 'read') {
      actionIndicator('read', step.target);
      // Offset/limit opsional dari model: kalau dia mau lanjut baca file gede,
      // dia bisa set step.limit + step.offset. Default 400 baris dengan nomor
      // baris — biar bug di baris 500 KELIHATAN, gak ketutup truncate 2000 char.
      const readResult = executeRead(step.target as string, step.offset || 1, step.limit || 400);
      const { result: r, label, content: preview } = readResult;
      print('read', label);
      printBlock(preview);
      pushHistory(buildReadHistory(step.target as string, preview, { start: r.start, end: r.end, total: r.totalLines }));
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `Read file: ${step.target}\n${preview}`, actionType: 'read', reasoning: step.reasoning });
      }
      continue;
    }

    // --- LIST_DIR ---
    if (step.action === 'list_dir') {
      actionIndicator('list_dir', step.target);
      const { target: dir, listing } = executeListDir(step.target);
      print('list_dir', dir);
      printBlock(listing);
      pushHistory(buildListHistory(dir, listing));
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `Listed directory: ${dir}\n${listing}`, actionType: 'list_dir', reasoning: step.reasoning });
      }
      continue;
    }

    // --- GLOB (M91) ---
    if (step.action === 'glob') {
      actionIndicator('glob', step.pattern);
      const prefix = step.path && step.path !== '.' ? `${String(step.path).replace(/[\\/]+$/, '')}/` : '';
      const g = globFiles(`${prefix}${String(step.pattern || '')}`, { base: getWorkspaceRoot() });
      if (!g.ok) {
        print('glob', `error: ${g.error}`);
        pushHistory(historyError('glob', g.error || 'glob gagal', { pattern: step.pattern }));
        consecutiveFailures++;
        continue;
      }
      const body = g.matches.length ? g.matches.join('\n') : '(tidak ada file yang cocok)';
      print('glob', `${g.total} file${g.truncated ? ` (ditampilkan ${g.matches.length})` : ''}`);
      printBlock(body);
      pushHistory({ action: 'glob', pattern: step.pattern, matches: g.matches, total: g.total, truncated: g.truncated, approved: true, verified: true });
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `Glob ${step.pattern}: ${body}`, actionType: 'glob', reasoning: step.reasoning });
      }
      continue;
    }

    // --- GREP (M91) ---
    if (step.action === 'grep') {
      actionIndicator('grep', step.pattern);
      const gr = grepFiles(String(step.pattern || ''), { base: getWorkspaceRoot(), path: step.path, include: step.include });
      if (!gr.ok) {
        print('grep', `error: ${gr.error}`);
        pushHistory(historyError('grep', gr.error || 'grep gagal', { pattern: step.pattern }));
        consecutiveFailures++;
        continue;
      }
      const body = gr.matches.length ? gr.matches.map((m) => `${m.file}:${m.line}: ${m.text}`).join('\n') : '(tidak ada yang cocok)';
      print('grep', `${gr.total} match${gr.truncated ? ` (ditampilkan ${gr.matches.length})` : ''}`);
      printBlock(body);
      pushHistory({ action: 'grep', pattern: step.pattern, matches: gr.matches, total: gr.total, truncated: gr.truncated, approved: true, verified: true });
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `Grep ${step.pattern}:\n${body}`, actionType: 'grep', reasoning: step.reasoning });
      }
      continue;
    }

    // --- TODO (M91) ---
    if (step.action === 'todo') {
      actionIndicator('todo', todoSummary(Array.isArray(step.todos) ? step.todos : []));
      todoItems = Array.isArray(step.todos) ? step.todos : [];
      const text = formatTodoList(todoItems);
      print('todo', todoSummary(todoItems));
      printBlock(text);
      pushHistory({ action: 'todo', items: todoItems, approved: true, verified: true });
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `TODO plan:\n${text}`, actionType: 'todo', reasoning: step.reasoning });
      }
      continue;
    }

    // --- ASK_USER (M91) ---
    if (step.action === 'ask_user') {
      actionIndicator('ask_user', step.question);
      const question = String(step.question || '').trim();
      print('ask', question);
      if (step.options && step.options.length) {
        printBlock(step.options.map((o, k) => `${k + 1}. ${o}`).join('\n'));
      }
      let answer = '';
      if (typeof askUser === 'function') {
        try { answer = String(await askUser(question, step.options || [])).trim(); } catch { answer = ''; }
      }
      if (!answer) {
        answer = '(user tidak menjawab — lanjut dengan asumsi paling masuk akal, sebutkan asumsimu di SUMMARY)';
      }
      print('answer', answer);
      pushHistory({ action: 'ask_user', question, options: step.options || [], answer, approved: true, verified: true });
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `Ask user: ${question}\nAnswer: ${answer}`, actionType: 'ask_user', reasoning: step.reasoning });
      }
      continue;
    }

    // --- MAKE TOOL (M109) — agent bikin plugin + skill dari memory ---
    if (step.action === 'make_tool') {
      actionIndicator('make_tool', step.target as string);
      const name = (step.target as string).trim();
      const summary = (step.value as string).trim();
      const code = (step.content as string).trim();
      const description = (step.new_content as string).trim();
      let made = 0;

      // 1. tulis plugin
      try {
        const { pluginsDir } = await import('./core/plugins.ts');
        const pluginDir = pluginsDir();
        fs.mkdirSync(pluginDir, { recursive: true });
        const pluginCode = `// auto-generated tool: ${name} (M109)\nexport default {\n  name: '${name}',\n  summary: '${summary}',\n  format: \`Format ${name}:\\nREASONING: <alasan>\\nACTION: ${name}\\n<args>\`,\n  async run(ctx) {\n${code.replace(/^/gm, '    ')}\n  },\n};\n`;
        fs.writeFileSync(path.join(pluginDir, `${name}.mjs`), pluginCode, 'utf8');
        made++;
      } catch (err) {
        print('error', `gagal nulis plugin: ${(err as Error).message}`);
      }

      // 2. tulis skill
      if (description) {
        try {
          const { writeSkill } = await import('./core/skills.ts');
          writeSkill({ name, description: summary || description.slice(0, 120), body: description + (description.includes('```') ? '' : `\n\nKode:\n\`\`\`js\n${code}\n\`\`\``) });
          made++;
        } catch (err) {
          print('error', `gagal nulis skill: ${(err as Error).message}`);
        }
      }

      // 3. reload plugin
      if (made > 0) {
        try {
          const { loadPlugins } = await import('./core/plugins.ts');
          await loadPlugins();
        } catch { /* reload best-effort */ }
      }

      pushHistory({ action: 'make_tool', target: name, summary: `${made} artifact dibuat`, approved: true, verified: made > 0 });
      print('make_tool', `tool "${name}" dibuat (${made} artifact)`);
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `make_tool: ${name} (${made} artifact)`, actionType: 'make_tool', reasoning: step.reasoning });
      }
      continue;
    }

    // --- REMEMBER ---
    if (step.action === 'remember') {
      actionIndicator('remember', step.key);
      executeRemember(step.key as string, step.value as string, instruction);
      print('remember', `${step.key}: ${step.value}`);
      pushHistory(buildRememberHistory(step.key as string, step.value as string));
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `Remembered: ${step.key} = ${step.value}`, actionType: 'remember', reasoning: step.reasoning });
      }
      continue;
    }

    // --- DELEGATE CLI AGENT ---
    if (step.action === 'delegate') {
      actionIndicator('delegate', `${step.agent}: ${step.task}`);
      if (!['qwen', 'claude', 'agy'].includes(step.agent as string)) {
        const error = `CLI agent tidak diizinkan: ${step.agent}`;
        print('blocked', error);
        pushHistory({ action: 'delegate', agent: step.agent, task: step.task, verified: false, error });
        continue;
      }
      const approval = await askApproval(`delegate ke ${step.agent}`);
      if (!approval.approved) {
        const error = 'delegasi dibatalkan oleh user';
        pushHistory({ action: 'delegate', agent: step.agent, task: step.task, approved: false, verified: false, error });
        return `Delegasi dibatalkan: ${step.agent}.`;
      }
      if (!budget.consume('providerCall')) {
        const error = 'budget provider call habis';
        print('blocked', error);
        pushHistory({ action: 'delegate', agent: step.agent, task: step.task, approved: true, verified: false, error });
        continue;
      }
      const delegateRequest = buildDelegateRequest(step.agent as string, step.task as string, getWorkspaceRoot());
      const result = await executeDelegate(delegateRequest.agent, delegateRequest.task, delegateRequest.options);
      if (result.ok) {
        print('delegate_ok', `${step.agent}: ${result.summary.slice(0, 2000)}`);
        pushHistory(buildDelegateHistory(step.agent as string, step.task as string, { summary: result.summary, artifacts: result.artifacts || [], changed_files: result.changed_files || [], tests: result.tests || [], tests_passed: result.tests_passed === true, approved: true, verified: result.verified === true }));
      } else {
        const delegateError = normalizeDelegateError(result);
        print('delegate_err', `${step.agent}: ${delegateError}`);
        pushHistory({ action: 'delegate', agent: step.agent, task: step.task, approved: true, verified: false, error: delegateError });
        pushHistory({ action: 'user_condition', condition: `[SISTEM: Delegasi ke ${step.agent} GAGAL: ${delegateError}. Kamu WAJIB memperbaiki task atau coba pendekatan lain sebelum bilang done.]` });
      }
      continue;
    }

    // --- MCP_CALL ---
    if (step.action === 'mcp_call') {
      actionIndicator('mcp_call', step.tool);
      print('mcp', `Memanggil tool: ${step.tool}`);
      try {
        const mcpRequest = buildMcpRequest(step.tool as string, step.toolArgs);
        let result: string;
        try {
          result = await executeMcp(mcpRequest.tool, mcpRequest.args, toolsForAgent);
        } catch (err: any) {
          // M86: pool bisa basi (server MCP reconnect / tool baru). Kalau model
          // nyebut tool yang tidak ada di pool → discover ulang SEKALI, coba lagi.
          if (!isUnknownMcpToolError(err?.message)) throw err;
          const refreshed = await refreshMcpPoolOnce(toolsForAgent as any, (agentConfig as any)?.mcpTools ?? null, {
            discover: () => discoverTools() as any,
            filter: (tools, allow) => filterToolsForAgent(tools as any, allow as any) as any,
          });
          if (!refreshed.refreshed) throw err;
          toolsForAgent = refreshed.tools as any;
          print('info', `MCP pool di-refresh: ${toolsForAgent.length} tool.`);
          result = await executeMcp(mcpRequest.tool, mcpRequest.args, toolsForAgent);
        }
        print('mcp', 'Hasil:');
        printBlock(result.slice(0, 2500) + (result.length > 500 ? '...' : ''));
        pushHistory(buildMcpHistory(step.tool as string, wrapUntrusted(result, 'mcp_call', step.tool)));
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: `Called tool: ${step.tool}\nResult: ${result.slice(0, 500)}${result.length > 500 ? '...' : ''}`, actionType: 'mcp_call', detail: { tool: step.tool, result }, reasoning: step.reasoning });
        }
      } catch (err: any) {
        // M86: pesan error dikasih nama tool yang tersedia — biar model bisa
        // memperbaiki nama toolnya di langkah berikutnya, bukan nyoba ngulang.
        const poolNames = mcpToolNames(toolsForAgent as any);
        const hint = poolNames.length
          ? ` Tool MCP tersedia: ${poolNames.slice(0, 30).join(', ')}${poolNames.length > 30 ? ', …' : ''}.`
          : ' (tidak ada MCP tool aktif)';
        print('mcp_err', `${err.message}${hint}`);
        pushHistory(historyError('mcp_call', `${err.message}${hint}`, { tool: step.tool, result: `ERROR: ${err.message}` }));
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: `Tool error: ${step.tool}\nError: ${err.message}`, actionType: 'mcp_call', detail: { tool: step.tool, error: err.message }, reasoning: step.reasoning });
        }
      }
      // Auto-done jika task hanya satu mcp_call dan tidak ada kata lanjutan
      const continueWords = /(lanjut|terus|setelah|kemudian|lalu|selanjutnya)/i;
      if (history.length === 1 && !continueWords.test(instruction)) {
        print('done', 'Task selesai dengan mcp_call.');
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: 'Task selesai dengan mcp_call.', actionType: 'done', reasoning: 'Auto-done after mcp_call', approved: true });
        } else {
          logStep({ task: instruction, actionType: 'done', detail: null, reasoning: 'Auto-done after mcp_call', approved: true });
        }
        blank();
        return 'Task selesai dengan mcp_call.';
      }
      continue;
    }

// --- WEB_SEARCH ---
    if (step.action === 'web_search') {
      actionIndicator('web_search', step.query);
      webSearchCount++;
      if (!budget.consume('search')) {
        // Kalau model tetap memilih search setelah budget habis, pakai URL resmi yang
        // sudah ditemukan untuk fetch sekali—jangan buang hasil riset cuma karena
        // model mengulang ACTION web_search.
        const candidates = collectUrls(history);
        const chosen = chooseOfficialUrl(candidates);
        if (chosen && budget.consume('fetch')) {
          print('info', `Batas search tercapai — ambil isi sumber: ${chosen}`);
          const page = await executeFetch(chosen as string);
          if (page.ok) {
            pushHistory({ action: 'web_fetch', url: page.url, summary: wrapUntrusted(focusWebText(page.text, instruction).slice(0, 30000), 'web_fetch', page.url) });
            actionIndicator('web_fetch', chosen);
            printBlock(page.text.slice(0, 800), 2);
            print('info', `Isi halaman disimpan ke history (${page.text.length} karakter) — agent akan merangkum, bukan menyalin mentah.`);
          } else {
            pushHistory({ action: 'web_fetch', url: chosen, summary: `ERROR: ${page.error}` });
          }
        }
        print('info', `Budget search habis (${budget.snapshot().limits.searches}x) — memaksa rangkuman dari data yang ada.`);
        const researchPacket = packetFromHistory(history, instruction);
        const compactEvidence = compactResearchContext(researchPacket, { maxChars: 1500 });
        const forcedInstruction = buildForcedResearchPrompt(instruction, compactEvidence);
        const fr = await planStepWithRetry(askWithFallback, { instruction: forcedInstruction, fileSnapshot, history, agentMd, recentMemory, availableTools: toolsForAgent, webSearchCount, systemPromptOverride }, { maxAttempts: 2 });
        const forcedStep = fr.ok ? fr.step : { action: 'done', summary: '', reasoning: 'paksa selesai (model gak kooperatif)' };
        // Model gak kooperatif / summary kosong → jawab dari evidence terstruktur,
        // BUKAN step.summary (step di sini web_search, summary-nya undefined).
        const evidenceSummary = buildEvidenceFallback(instruction, history);
        if (forcedStep.action === 'done' && forcedStep.summary && forcedStep.summary.trim()) {
          print('done', forcedStep.summary);
          if (threadId) {
            logStep({ threadId, role: 'assistant', content: forcedStep.summary, actionType: 'done', reasoning: forcedStep.reasoning });
          }
          blank();
          return forcedStep.summary;
        }
        print('done', evidenceSummary);
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: evidenceSummary, actionType: 'done', reasoning: forcedStep.reasoning || 'forced-evidence-fallback' });
        }
        blank();
        return evidenceSummary;
      }

      print('web_search', step.query);
      try {
        const { provider, results } = await executeSearch(step.query as string) as { provider: string; results: Array<{ url: string; title: string; snippet: string }> };
        print('sources', results.length ? results.map(r => r.url).join('\n') : '(tidak ada hasil)');
        const summary = results
          .map((r, idx) => `[${idx + 1}] ${r.title}\n${r.url}\n${r.snippet}`)
          .join('\n\n');
        const searchRecord = buildSearchRecord(step.query as string, provider, results);
        pushHistory({ ...searchRecord, summary: wrapUntrusted(searchRecord.summary, 'web_search', step.query) });

        // Safety net fleksibel: kalau sudah dua search dan belum pernah membaca
        // halaman, ambil satu sumber resmi terbaik. Model tetap boleh langsung
        // done pada kasus snippet yang cukup; fetch ini hanya memastikan riset
        // data-spesifik (cuaca/harga/status) gak berhenti di daftar URL.
        if (webSearchCount >= 2 && !history.some(h => h.action === 'web_fetch') && budget.consume('fetch')) {
          const candidates = collectUrls(history);
          const official = chooseOfficialUrl(candidates);
          const ordered = [...new Set([official, ...candidates].filter(Boolean))];
          let fetched = false;
          for (const chosen of ordered.slice(0, 3)) {
            print('info', `Dua search selesai — baca sumber terbaik: ${chosen}`);
            const page = await executeFetch(chosen as string);
            if (page.ok) {
              pushHistory({ action: 'web_fetch', url: page.url, summary: wrapUntrusted(focusWebText(page.text, instruction).slice(0, 30000), 'web_fetch', page.url) });
              actionIndicator('web_fetch', chosen);
              printBlock(page.text.slice(0, 800), 2);
              print('info', `Isi halaman disimpan ke history (${page.text.length} karakter) — agent akan merangkum, bukan menyalin mentah.`);
              fetched = true;
              break;
            }
          }
          if (!fetched) pushHistory({ action: 'web_fetch', url: ordered[0] || '', summary: 'ERROR: semua sumber kandidat gagal di-fetch' });
        }
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: `Searched: ${step.query}\nSources: ${results.map(r => r.url).join(', ')}`, actionType: 'web_search', detail: { query: step.query, provider, sources: results.map(r => r.url) }, reasoning: step.reasoning });
        }
      } catch (err: any) {
        print('search_err', err.message);
        pushHistory({ action: 'web_search', query: step.query, provider: null, summary: `ERROR: ${err.message}` });
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: `Search error: ${step.query}\nError: ${err.message}`, actionType: 'web_search', detail: { query: step.query, error: err.message }, reasoning: step.reasoning });
        }
      }
      continue;
    }

    // --- WEB_FETCH ---
    if (step.action === 'web_fetch') {
      if (!budget.consume('fetch')) {
        print('blocked', `Budget fetch habis (${budget.snapshot().limits.fetches}x) — pakai data yang sudah ada di history.`);
        pushHistory(historyCondition(`Budget web_fetch habis. Jangan fetch lagi; rangkum evidence yang sudah ada.`));
        continue;
      }
      actionIndicator('web_fetch', step.url);
      try {
        const page = await executeFetch(step.url as string);
        if (!page.ok) {
          print('search_err', `Fetch gagal (${page.error})${page.status ? ` HTTP ${page.status}` : ''}`);
          pushHistory({ action: 'web_fetch', url: step.url, summary: `ERROR: ${page.error}${page.status ? ` HTTP ${page.status}` : ''}`, verified: false, error: page.error });
        } else {
          const summary = page.text || '(halaman kosong)';
          printBlock(summary.slice(0, 800), 2);
          print('info', `Isi halaman disimpan ke history (${summary.length} karakter) — agent akan merangkum, bukan menyalin mentah.`);
          const fetchVerification = verifyAction({ action: 'web_fetch', text: summary });
          pushHistory(buildFetchRecord(page.url, focusWebText(summary, instruction).slice(0, 30000), fetchVerification.ok, fetchVerification.reason));
          if (threadId) {
            logStep({ threadId, role: 'assistant', content: `Fetched: ${page.url}`, actionType: 'web_fetch', detail: { url: page.url, status: page.status, chars: summary.length }, reasoning: step.reasoning });
          }
        }
      } catch (err: any) {
        print('search_err', err.message);
        pushHistory({ action: 'web_fetch', url: step.url, summary: `ERROR: ${err.message}` });
      }
      continue;
    }

    // --- WRITE / APPEND / MKDIR ---
    if (step.action === 'write' || step.action === 'append' || step.action === 'mkdir') {
      // `step.target` bertipe opsional di PlanStep (action seperti `done` tidak
      // punya target), tapi di cabang ini planStep SELALU mengisinya — lihat
      // plan.ts: setiap action tulis mengambil TARGET dari respons model.
      // `!` di sini menyatakan asumsi lama yang sudah ada di runtime JS.
      actionIndicator(step.action, step.target);
      const targetPath = resolveWorkspacePath(step.target!);
      const rejected = rejectWriteReason(step.target!, step.action);
      if (rejected) {
        print('blocked', `${step.action} ditolak: ${rejected}`);
        pushHistory({ action: step.action, target: step.target, verified: false, error: rejected });
        continue;
      }
      if (step.action === 'write' || step.action === 'append') {
        print('diff', step.target);
        const before = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, 'utf8') : '';
        printBlock(showDiff(before, (step.action === 'append' ? before + step.content : step.content) as string));
      } else printBlock(`Direktori baru: ${step.target}`);
      sep();
      const opApproval = await askApproval(step.action);
      if (!opApproval.approved) return `${step.action} dibatalkan, task dihentikan.`;
      try {
        const oldContent = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, 'utf8') : '';
        const mutation = buildMutationPlan({ action: step.action, target: step.target, before: oldContent, content: step.content } as any);
        const content = mutation.finalContent;
        if (step.action !== 'mkdir') saveSnapshot({ filepath: step.target!, content: oldContent, isNewFile: !fs.existsSync(targetPath) });
        const result = executeSafeMutation(step.action, step.target as string, step.content as string);
        if (!result.ok) return `${step.action} gagal: ${result.error}`;
        // M44: auto-lint gate — cek syntax file JS setelah tulis, rollback kalau error
        if (step.action !== 'mkdir') {
          const lint = lintWrittenFile(step.target as string, oldContent);
          if (!lint.ok) {
            print('error', lint.error);
            pushHistory({ action: step.action, target: step.target, approved: true, verified: false, error: lint.error });
            pushHistory({ action: 'user_condition', condition: recoveryHint({ error: lint.error, action: step.action, attempt: consecutiveFailures + 1 }) });
            continue;
          }
        }
        const actual = step.action === 'mkdir' ? fs.existsSync(targetPath) : fs.readFileSync(targetPath, 'utf8');
        const verification = step.action === 'mkdir' ? { ok: fs.statSync(targetPath).isDirectory(), reason: 'direktori terbukti ada' } : verifyAction({ action: 'edit', target: step.target, expectedContent: content, actualContent: actual });
        print(verification.ok ? 'verify_ok' : 'error', verification.reason);
        pushHistory(buildMutationHistory(step.action, step.target as string, result, verification));
        continue;
      } catch (err: any) {
        pushHistory({ action: step.action, target: step.target, verified: false, error: err.message });
        return `${step.action} gagal: ${err.message}`;
      }
    }

    // --- EDIT ---
    // Dikembalikan 2026-10-17 setelah commit bff2c6a (30 Agt) "fixed syntax error"
    // menghapus seluruh handler ini — sejak itu ACTION: edit diparse tapi tak pernah
    // dieksekusi dan saveSnapshot tak pernah terpanggil (rollback tanpa data).
    if (step.action === 'edit') {
      actionIndicator('edit', step.target);
      const target = step.target as string;
      const targetPath = resolveWorkspacePath(target);

      // Guard EKSPLISIT: readFileSafe menolak di jalur BACA, tapi tulis butuh cek
      // sendiri — tanpa ini path terblokir (.env, .git, keluar root) tetap ke-tulis.
      if (!isSafePath(target)) {
        print('blocked', `Path diblokir karena keamanan: ${target}`);
        pushHistory({ action: 'edit', target, approved: false });
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: `Edit blocked (unsafe path): ${target}`, actionType: 'edit', detail: { target, blocked: true }, reasoning: step.reasoning, approved: false });
        }
        continue;
      }

      const existedBefore = fs.existsSync(targetPath);
      const oldContent = existedBefore ? fs.readFileSync(targetPath, 'utf8') : '';
      const editPlan = buildEditPlan(target, oldContent, step.new_content);

      print('diff', target);
      printBlock(showDiff(oldContent, step.new_content as string));
      sep();

      const editApproval = await askApproval('edit');
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `Edit requested: ${target}`, actionType: 'edit', detail: { target, providerUsed: fallbackState.lastProvider }, reasoning: step.reasoning, approved: editApproval.approved });
      }
      if (!editApproval.approved) {
        print('rejected', 'Langkah dibatalkan, task dihentikan.');
        pushHistory({ action: 'edit', target, approved: false });
        return 'Edit dibatalkan, task dihentikan.';
      }
      if (editApproval.condition) {
        pushHistory({ action: 'user_condition', condition: editApproval.condition });
      }

      // Snapshot SEBELUM tulis — utk SEMUA file, termasuk file BARU
      // (is_new_file=1 -> rollback = hapus file). Gagal snapshot = edit dibatalkan,
      // jangan tulis tanpa jaring pengaman rollback.
      try {
        saveSnapshot({ filepath: target, content: oldContent, isNewFile: !existedBefore });
        print('snapshot', editPlan.existedBefore ? `${target} disimpan.` : `${target} (file baru) — rollback = hapus file.`);
      } catch (err: any) {
        print('error', `Gagal simpan snapshot: ${err.message} — edit DIBATALKAN.`);
        return 'Edit dibatalkan: snapshot gagal disimpan.';
      }

      try {
        const parent = path.dirname(targetPath);
        if (parent && !fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
        fs.writeFileSync(targetPath, step.new_content as string, 'utf8');
      } catch (err: any) {
        print('error', `Gagal menulis ${target}: ${err.message}`);
        pushHistory({ action: 'edit', target, approved: true, error: err.message });
        return `Edit gagal: ${err.message}`;
      }
      // M44: auto-lint gate untuk edit
      const editLint = lintWrittenFile(target, oldContent);
      if (!editLint.ok) {
        print('error', editLint.error);
        pushHistory(buildEditHistory(target, false, editLint.error));
        pushHistory(historyCondition(recoveryHint({ error: editLint.error, action: 'edit', attempt: consecutiveFailures + 1 })));
        continue;
      }

      const editVerification = verifyAction({ action: 'edit', target, expectedContent: step.new_content, actualContent: fs.readFileSync(targetPath, 'utf8') });
      print(editVerification.ok ? 'verify_ok' : 'error', editVerification.reason);
      print('edit_ok', `${target} ${existedBefore ? 'diupdate' : 'dibuat'}.`);
      lastTarget = target;
      pushHistory(buildEditHistory(target, editVerification.ok, editVerification.reason));
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `File edited: ${target}`, actionType: 'edit', detail: { target, applied: true, isNewFile: !existedBefore }, reasoning: step.reasoning });
      }
      continue;
    }

    // --- DELETE / RENAME / MOVE ---
    // Gate-nya ada di modes.js (DESTRUCTIVE_ACTIONS) dan approval.js
    // (isDangerous). Handler ini yang eksekusi — TIDAK boleh nge-bypass gate,
    // dan SELALU minta approval (safe & wellwell nolak, yolo auto-approve).
    if (step.action === 'delete' || step.action === 'rename' || step.action === 'move') {
      actionIndicator(step.action, step.dest ? `${step.target} → ${step.dest}` : step.target);

      // Guard path SEBELUM apa-apa — jangan tampilin diff buat path terblokir.
      if (!isSafePath(step.target as string)) {
        print('blocked', `Path diblokir karena keamanan: ${step.target}`);
        pushHistory({ action: step.action, target: step.target, approved: false, blocked: true });
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: `${step.action} blocked (unsafe path): ${step.target}`, actionType: step.action, detail: { target: step.target, blocked: true }, reasoning: step.reasoning, approved: false });
        }
        continue;
      }

      // `step.target` opsional di PlanStep, tapi cabang destruktif selalu
      // diisi planStep. Dinyatakan di sini supaya `inspectTarget` menerima
      // string — bukan mengubah runtime, cuma mengetik asumsi yang sudah ada.
      const destructiveTarget = step.target!;
      const info = inspectTarget(destructiveTarget);
      const destructivePlan = buildDestructivePlan(step.action, destructiveTarget, step.dest, info);
      const reject = rejectReason(destructiveTarget, info);
      if (reject) {
        print('blocked', `Tidak bisa ${step.action} ${destructiveTarget}: ${reject}`);
        pushHistory({ action: step.action, target: destructiveTarget, approved: false, error: reject });
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: `${step.action} rejected: ${reject}`, actionType: step.action, detail: { target: destructiveTarget, error: reject }, reasoning: step.reasoning, approved: false });
        }
        continue;
      }

      // Tampilkan APA yang bakal kena, jangan cuma nama file. Hapus file
      // tanpa nunjukin isinya = user approve sesuatu yang dia gak liat.
      print('diff', step.dest ? `${destructiveTarget} → ${step.dest}` : destructiveTarget);
      const desc = describeTarget(destructivePlan.target, destructivePlan.info);
      printBlock(formatDestructivePreview({ action: destructivePlan.action, target: destructivePlan.target, info: destructivePlan.info, description: desc }));
      sep();

      const opApproval = await askApproval(step.action);
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `${step.action} requested: ${destructiveTarget}`, actionType: step.action, detail: { target: destructiveTarget, dest: step.dest, providerUsed: fallbackState.lastProvider }, reasoning: step.reasoning, approved: opApproval.approved });
      }
      if (!opApproval.approved) {
        print('rejected', 'Langkah dibatalkan, task dihentikan.');
        pushHistory({ action: step.action, target: destructiveTarget, approved: false });
        return `${step.action} dibatalkan, task dihentikan.`;
      }
      if (opApproval.condition) {
        pushHistory({ action: 'user_condition', condition: opApproval.condition });
      }

      // SNAPSHOT WAJIB buat delete. Tanpa isi file di DB, /rollback cuma bisa
      // bilang "file-nya udah ilang". Gagal simpan = hapus DIBATALKAN.
      // rename/move gak butuh: file-nya masih ada, cuma pindah nama/lokasi.
      if (step.action === 'delete' && info.ok && info.kind === 'file') {
        try {
          saveSnapshot({ filepath: destructiveTarget, content: info.content, isNewFile: false });
          print('snapshot', `${destructiveTarget} disimpan — /rollback bisa balikin.`);
        } catch (err: any) {
          print('error', `Gagal simpan snapshot: ${err.message} — delete DIBATALKAN.`);
          return 'Delete dibatalkan: snapshot gagal disimpan.';
        }
      }

      const res = executeDestructive(step.action, step.target as string, step.dest);
      if (!res.ok) {
        print('error', `Gagal ${step.action} ${step.target}: ${res.error}`);
        pushHistory({ action: step.action, target: step.target, approved: true, error: res.error });
        return `${step.action} gagal: ${res.error}`;
      }

      const verb = destructiveVerb(step.action, step.dest);
      print(`${step.action}_ok`, `${step.target} ${verb}.`);
      lastTarget = (step.dest || step.target) as string | null;
      pushHistory(buildDestructiveHistory(step.action, step.target as string, step.dest, true));
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `${step.action} applied: ${step.target}`, actionType: step.action, detail: { target: step.target, dest: step.dest, applied: true }, reasoning: step.reasoning });
      }
      continue;
    }

    // --- PYTHON / NODE (M71, WS-4 T1) ---
    // Kode agent dijalankan lewat stdin (`python3 -`), stdout = hasil step.
    // Approval: SAMA kayak bash — kode bisa mkdir/rm/network, jadi wajib
    // lewat askApproval di mode SAFE. YOLO tetap auto-approve (memang gitu).
    if (step.action === 'python' || step.action === 'node') {
      const lang = step.action === 'python' ? 'python' : 'node';
      const source = step.code ?? '';
      actionIndicator(step.action, lang);
      print('bash', `--- ${lang} ---`);

      const codeApproval = await askApproval(step.action, { forceAsk: false });
      if (!codeApproval.approved) {
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: `Code denied (${lang})`, actionType: step.action, detail: { lang, providerUsed: fallbackState.lastProvider }, reasoning: step.reasoning, approved: false });
        } else {
          logStep({ task: instruction, actionType: step.action, detail: { lang, providerUsed: fallbackState.lastProvider }, reasoning: step.reasoning, approved: false });
        }
        print('rejected', 'Eksekusi kode dibatalkan, task dihentikan.');
        return 'Eksekusi kode dibatalkan, task dihentikan.';
      }
      if (codeApproval.condition) {
        pushHistory({ action: 'user_condition', condition: codeApproval.condition });
      }

      const { executeCode } = await import('./core/execution/code.ts');
      const codeResult = await executeCode(lang, source);
      print(codeResult.ok ? 'verify_ok' : 'error',
        codeResult.ok
          ? `kode ${lang} sukses`
          : codeResult.missingRuntime
            ? `runtime ${lang} tidak ada di device ini`
            : `kode ${lang} gagal (exit ${codeResult.code})`);
      if (codeResult.stdout) print('exit_code', codeResult.stdout);
      if (codeResult.stderr) print('stderr', codeResult.stderr);

      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `${lang} result: ${codeResult.stdout || codeResult.stderr}`.slice(0, 2000), actionType: step.action, detail: { lang, providerUsed: fallbackState.lastProvider, ...codeResult }, reasoning: step.reasoning, approved: true });
      } else {
        logStep({ task: instruction, actionType: step.action, detail: { lang, providerUsed: fallbackState.lastProvider, ...codeResult }, reasoning: step.reasoning, approved: true });
      }
      pushHistory({
        action: step.action,
        command: source,
        approved: true,
        result: { code: codeResult.code, ok: codeResult.ok, stdout: codeResult.stdout, stderr: codeResult.stderr },
        verified: codeResult.ok,
        error: codeResult.ok ? undefined : codeResult.stderr,
      } as never);

      if (!codeResult.ok) {
        consecutiveFailures++;
        print('error', 'Kode gagal — perbaiki penyebabnya, jangan ulang kode yang sama.');
      } else {
        consecutiveFailures = 0;
      }
      continue;
    }

    // --- BASH ---
    if (step.action === 'bash') {
      actionIndicator('bash', step.command);
      print('bash', step.command);

      const { checkPackageSafety } = await import('./package-safety.js');
      const safety = await checkPackageSafety(step.command);

      if (safety) {
        print('safety', '');
        safety.flags.forEach(f => printBlock(f));
        if (safety.blocked) {
          print('blocked', 'Command diblokir otomatis karena alasan keamanan.');
          if (threadId) {
            logStep({ threadId, role: 'assistant', content: `Command blocked: ${step.command}`, actionType: 'bash', detail: { command: step.command, blocked: true }, reasoning: step.reasoning, approved: false });
          } else {
            logStep({ task: instruction, actionType: 'bash', detail: { command: step.command, blocked: true }, reasoning: step.reasoning, approved: false });
          }
          print('rejected', 'Command dibatalkan, task dihentikan.');
          return 'Command dibatalkan, task dihentikan.';
        }
      }

      const dangerous = isDangerous(step.command as string);
      const bashApproval = await askApproval('bash', { forceAsk: dangerous });

      if (!bashApproval.approved) {
        if (threadId) {
          logStep({ threadId, role: 'assistant', content: `Command denied: ${step.command}`, actionType: 'bash', detail: { command: step.command, providerUsed: fallbackState.lastProvider }, reasoning: step.reasoning, approved: false });
        } else {
          logStep({ task: instruction, actionType: 'bash', detail: { command: step.command, providerUsed: fallbackState.lastProvider }, reasoning: step.reasoning, approved: false });
        }
        print('rejected', 'Command dibatalkan, task dihentikan.');
        return 'Command dibatalkan, task dihentikan.';
      }
      if (bashApproval.condition) {
        pushHistory({ action: 'user_condition', condition: bashApproval.condition });
      }

      // `step.command` opsional di PlanStep, tapi cabang bash selalu diisi
      // planStep. `as string` mengikuti pola yang sudah dipakai beberapa baris
      // di atas (isDangerous) — bukan asumsi baru.
      const result = await executeBash(step.command as string);
      const bashVerification = verifyAction({ action: 'bash', result });
      print(bashVerification.ok ? 'verify_ok' : 'error', bashVerification.reason);
      print('exit_code', `${result.code}  stdout: ${result.stdout || '(kosong)'}`);
      if (result.stderr) print('stderr', result.stderr);

      if (threadId) {
        logStep({ threadId, role: 'assistant', content: formatBashOutput(step.command as string, result), actionType: 'bash', detail: { command: step.command as string, providerUsed: fallbackState.lastProvider, ...result }, reasoning: step.reasoning, approved: true });
      } else {
        logStep({ task: instruction, actionType: 'bash', detail: { command: step.command, providerUsed: fallbackState.lastProvider, ...result }, reasoning: step.reasoning, approved: true });
      }
      pushHistory(buildBashHistory(step.command as string, result, bashVerification));

      // M50: recovery engine. Bash yang gagal tidak cuma dicatat — diklasifikasi
      // lalu diberi hint spesifik supaya model memperbaiki penyebabnya, bukan
      // mengulang command yang sama.
      if (!bashVerification.ok) {
        consecutiveFailures++;
        const decision = decideBashRecovery({
          error: `${result.stderr || ''} ${bashVerification.reason || ''} exit ${result.code}`,
          action: 'bash',
          command: step.command,
          attempt: consecutiveFailures,
        });
        journalLog({ type: 'note', text: `recovery bash: ${decision.action} (${decision.kind}) ${decision.reason}` });
        if (decision.action === 'stop') {
          const stopMsg = `Task dihentikan oleh recovery engine: ${decision.reason}`;
          print('stop', stopMsg);
          journalLog({ type: 'status', status: TASK_STATUS.FAILED, reason: decision.reason });
          pushHistory(historyNote(stopMsg))
          // M99: task gagal juga dapet reflect (biar learning ga ilang).
          try {
            const { autoReflect } = await import('./core/memory-reflect.ts');
            autoReflect({
              instruction,
              summary: `Task gagal: ${decision.reason}`,
              steps: (history as Array<{ action?: string; target?: string; verified?: boolean }>)
                .filter((h) => h && h.action).slice(-12)
                .map((h) => ({ action: String(h.action), target: h.target, ok: h.verified !== false })),
              task_id: threadId ? String(threadId) : null,
            });
          } catch { /* best-effort */ }
          return stopMsg;
        }
        pushHistory(historyCondition(recoveryHint({
          error: `${result.stderr || ''} ${bashVerification.reason || ''}`,
          action: 'bash',
          attempt: consecutiveFailures,
        })));
      } else {
        consecutiveFailures = 0;
      }
      continue;
    }

    // --- GH (M110) — GitHub CLI: read-only + write lewat approval ---
    if (step.action === 'gh') {
      const sub = String(step.sub || '').toLowerCase();
      const { GH_WRITE_SUBS, runGhSub } = await import('./core/gh.ts');
      actionIndicator('gh', sub);
      const isWrite = (GH_WRITE_SUBS as string[]).includes(sub);
      if (isWrite) {
        const ghApproval = await askApproval(`gh ${sub}`, { forceAsk: true });
        if (!ghApproval.approved) {
          print('rejected', `gh ${sub} dibatalkan user.`);
          pushHistory({ action: 'gh', target: step.target, approved: false });
          continue;
        }
      }
      const ghRes = runGhSub(sub, { target: step.target, title: step.title, body: step.body });
      if (ghRes.ok) {
        print('gh', ghRes.out || '(ok, tanpa output)');
        pushHistory({ action: 'gh', target: step.target, approved: true, verified: true, output: ghRes.out });
        consecutiveFailures = 0;
      } else {
        print('error', ghRes.error || 'gh gagal');
        pushHistory({ action: 'gh', target: step.target, approved: true, verified: false, error: ghRes.error || 'gh gagal' });
        consecutiveFailures++;
        // M110: gh gagal terus → stop, jangan biarin loop (dulu: model ngulang
        // gh dengan TARGET username → error → ngulang lagi).
        if (consecutiveFailures >= 5) {
          const stopMsg = `Task dihentikan: gh gagal ${consecutiveFailures}x berturut-turut (${ghRes.error || 'error'}).`;
          print('stop', stopMsg);
          journalLog({ type: 'status', status: TASK_STATUS.FAILED, reason: 'gh failures' });
          return stopMsg;
        }
      }
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `gh ${sub}: ${ghRes.ok ? ghRes.out : ghRes.error}`, actionType: 'gh', reasoning: step.reasoning, approved: true });
      }
      continue;
    }

    // --- PLUGIN TOOL (M92) ---
    const pluginTool = getPlugin(step.action as string);
    if (pluginTool) {
      actionIndicator(step.action, pluginTool.summary || 'plugin');
      const args = (step.args as Record<string, string>) || {};
      if (pluginTool.needsApproval) {
        const approval = await askApproval(step.action as string, { forceAsk: false });
        if (!approval.approved) {
          print('rejected', `Plugin ${step.action} dibatalkan user.`);
          pushHistory({ action: step.action, plugin: true, args, approved: false });
          continue;
        }
      }
      let normalized: { ok: boolean; output: string; error?: string };
      try {
        const res = await pluginTool.run({
          args,
          step: { action: step.action as string, reasoning: step.reasoning },
          cwd: process.cwd(),
          workspaceRoot: getWorkspaceRoot(),
        });
        if (typeof res === 'string') normalized = { ok: true, output: res };
        else if (res && typeof res === 'object') {
          const r = res as { ok?: boolean; output?: string; error?: string };
          normalized = { ok: r.ok !== false, output: String(r.output ?? ''), error: r.ok === false ? String(r.error ?? 'plugin gagal') : undefined };
        } else normalized = { ok: Boolean(res), output: res == null ? '' : String(res) };
      } catch (err: any) {
        normalized = { ok: false, output: '', error: err?.message || String(err) };
      }
      if (normalized.ok) {
        print(step.action as string, normalized.output ? '' : '(ok, tanpa output)');
        if (normalized.output) printBlock(normalized.output);
        pushHistory({ action: step.action, plugin: true, args, output: normalized.output, approved: true, verified: true });
        consecutiveFailures = 0;
      } else {
        print('error', normalized.error || 'plugin gagal');
        pushHistory({ action: step.action, plugin: true, args, output: normalized.output, approved: true, error: normalized.error || 'plugin gagal' });
        consecutiveFailures++;
      }
      if (threadId) {
        logStep({ threadId, role: 'assistant', content: `Plugin ${step.action}: ${normalized.output || normalized.error || ''}`.slice(0, 2000), actionType: step.action, reasoning: step.reasoning, approved: true });
      }
      continue;
    }
  }

  print('stop', loopStopReason
    ? `Task dihentikan: ${loopStopReason}.`
    : (Number.isFinite(maxLoops) ? `Sampai batas ${maxLoops} langkah tanpa selesai.` : 'Loop berhenti tanpa selesai.'));

  // M47: batas langkah BUKAN keberhasilan. Kembalikan laporan eksplisit yang
  // menyebut kriteria belum terbukti, supaya pemanggil (REPL/Telegram/squad)
  // tidak bisa salah menganggap task beres. Sebelumnya fungsi ini return
  // undefined — permukaan klaim palsu.
  const pendingCriteria = contractBlocksCompletion(
    contract as TaskContract,
    evidenceForContract(history, contract)
  );
  const verifiedCount = history.filter(h => h.verified === true).length;
  const report = [
    loopStopReason
      ? `Task BELUM selesai: ${loopStopReason}.`
      : (Number.isFinite(maxLoops)
        ? `Task BELUM selesai: batas ${maxLoops} langkah tercapai tanpa memenuhi kontrak.`
        : 'Task BELUM selesai: loop berhenti tanpa memenuhi kontrak.'),
    `Aksi terverifikasi: ${verifiedCount}.`,
    pendingCriteria.pending.length
      ? `Kriteria belum terbukti:\n${pendingCriteria.pending.map(t => `- ${t}`).join('\n')}`
      : '',
    'Jangan anggap task ini berhasil. Lanjutkan dari langkah terakhir atau perjelas instruksinya.',
  ].filter(Boolean).join('\n');

  printBlock(report);
  journalLog({ type: 'status', status: TASK_STATUS.FAILED, reason: loopStopReason ? `stuck loop: ${loopStopReason}` : `loop limit ${maxLoops}`, pending: pendingCriteria.pending });
  if (threadId) {
    logStep({ threadId, role: 'assistant', content: report, actionType: 'stop', reasoning: 'Loop limit reached', verified: false });
  } else {
    logStep({ task: instruction, actionType: 'stop', detail: { verified: verifiedCount, pending: pendingCriteria.pending }, reasoning: 'Loop limit reached', verified: false });
  }
  // M99: loop limit — reflect biar ada jejak learning.
  try {
    const { autoReflect } = await import('./core/memory-reflect.ts');
    autoReflect({
      instruction,
      summary: loopStopReason ? `Task gagal: ${loopStopReason}` : `Task gagal: loop limit ${maxLoops} tercapai`,
      steps: (history as Array<{ action?: string; target?: string; verified?: boolean }>)
        .filter((h) => h && h.action).slice(-12)
        .map((h) => ({ action: String(h.action), target: h.target, ok: h.verified !== false })),
      task_id: threadId ? String(threadId) : null,
    });
  } catch { /* best-effort */ }
  blank();
  return report;
}
