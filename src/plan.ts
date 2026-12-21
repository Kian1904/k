// src/plan.ts — LLM step planner: bangun prompt, parse balasan jadi action.
import { getSystemPrompt } from './prompts/system.js';
import { actionPattern, toolNames } from './core/tool-registry.ts';
import { ensurePluginsLoaded, parsePluginArgs, isPluginAction } from './core/plugins.ts';
import { formatMcpToolsForPrompt, MCP_FIRST_RULE } from './core/mcp-tools.ts';
import { parseTodoItems } from './core/todo-list.ts';
import { compactHistory } from './context-compaction.js';
import { formatGitContext } from './core/git-context.ts';

const DEBUG = process.argv.includes('--debug');
const dbg = (...args: unknown[]) => { if (DEBUG) console.log('[DEBUG:plan]', ...args); };

/** Signature askFn: biasanya askWithFallback, tapi test boleh pakai mock. */
export type AskFn = (
  systemPrompt: string,
  userPrompt: string,
  opts?: { onToken?: (token: string) => void }
) => Promise<string>;

/** Nama action yang dikenali parser (urutan di regex ACTION: sama persis). */
export type PlanActionName =
  | 'edit' | 'write' | 'append' | 'mkdir' | 'bash' | 'done' | 'read'
  | 'list_dir' | 'remember' | 'mcp_call' | 'web_search' | 'web_fetch'
  | 'chat' | 'delete' | 'rename' | 'move' | 'delegate'
  | 'python' | 'node' | 'glob' | 'grep' | 'todo' | 'ask_user'
  | 'make_tool' | 'gh';

/**
 * Satu langkah hasil parse balasan LLM. Field opsional karena isinya
 * bergantung pada `action` (bash → command, read → target/offset, dst).
 */
export interface PlanStep {
  action: PlanActionName;
  reasoning: string;
  summary?: string;
  command?: string;
  /** M71 (WS-4 T1) — source code untuk action python/node. */
  code?: string;
  target?: string;
  offset?: number;
  limit?: number;
  dest?: string;
  key?: string;
  value?: string;
  tool?: string;
  toolArgs?: Record<string, unknown>;
  query?: string;
  url?: string;
  reply?: string;
  agent?: string;
  task?: string;
  content?: string;
  new_content?: string;
  /** M91 — glob/grep: pola pencarian. */
  pattern?: string;
  /** M91 — glob/grep: direktori/file target (opsional). */
  path?: string;
  /** M91 — grep: filter nama file (opsional, mis. *.ts). */
  include?: string;
  /** M91 — todo: daftar langkah. */
  todos?: import('./core/todo-list.ts').TodoItem[];
  /** M91 — ask_user. */
  question?: string;
  options?: string[];
  /** M92 — plugin tool: argumen generik hasil parse field KEY: VALUE. */
  args?: Record<string, string>;
  /** M110 — gh: subcommand + field opsional. */
  sub?: string;
  title?: string;
  body?: string;
}

/**
 * Entry history itu heterogen: bentuknya beda per action (bash punya
 * result {code,stdout,stderr}, mcp_call/web_* punya result string, chat punya
 * reply, dst). Field yang polimorfik sengaja diakses longgar.
 */
export interface PlanHistoryEntry {
  action?: string;
  target?: string;
  dest?: string;
  content?: string;
  listing?: string;
  reply?: string;
  approved?: boolean;
  condition?: string;
  text?: string;
  command?: string;
  key?: string;
  value?: string;
  summary?: string;
  query?: string;
  // Bisa null: saat web_search gagal, run-task mengirim `provider: null`.
  provider?: string | null;
  url?: string;
  tool?: string;
  /** string utk mcp_call/web_search/web_fetch, {code,stdout,stderr} utk bash. */
  result?: any;
  [key: string]: unknown;
}

export interface PlanStepContext {
  instruction: string;
  fileSnapshot: string;
  history: PlanHistoryEntry[];
  agentMd?: string | null;
  recentMemory?: Array<{ key?: string; value?: string }> | null;
  availableTools?: Array<{
    name: string;
    description?: string;
    inputSchema?: {
      properties?: Record<string, { description?: string; type?: string }>;
      required?: string[];
    };
    [key: string]: unknown;
  }> | null;
  webSearchCount?: number;
  systemPromptOverride?: string;
}

export type PlanRetryResult =
  | { ok: true; step: PlanStep; attempts: number }
  | { ok: false; lastError: string | null; attempts: number; raw: string | null };

interface StepErrorLike extends Error { raw?: string }

/** Bikin Error yang nempel balasan mentah model, biar retry bisa nunjukin ke model. */
function stepError(msg: string, raw?: string): StepErrorLike {
  const e = new Error(raw === undefined ? msg : `${msg}\n`, raw as unknown as ErrorOptions) as StepErrorLike;
  e.raw = raw;
  return e;
}


/**
 * Bungkus planStep biar SATU balasan sampah dari model gak matiin seluruh task.
 *
 * Kenapa ini penting: provider gratis kadang balas teks biasa ("Oke, aku bantu
 * kamu...") atau formatnya setengah jadi. planStep() throw di kasus itu — dan
 * yang lama, throw-nya nyebar keluar runTask sampai gak ada yang nangkap sama
 * sekali. Hasilnya: task mati di langkah pertama, semua progress hilang, cuma
 * demi satu balasan jelek.
 *
 * Di sini tiap percobaan yang gagal dikirim ulang ke model BESERTA kesalahannya,
 * jadi model dapat kesempatan kedua (dan ketiga). Ini "self-correcting" yang
 * beneran: bukan nyembunyiin error, tapi minta model benerin.
 *
 * Selalu resolve — TIDAK pernah throw. Pemanggil tinggal cek ok.
 */
export async function planStepWithRetry(
  askFn: AskFn,
  ctx: PlanStepContext,
  { maxAttempts = 3, onRetry }: { maxAttempts?: number; onRetry?: (attempt: number, maxAttempts: number, message: string) => void } = {}
): Promise<PlanRetryResult> {
  let lastError: string | null = null;
  let lastRaw: string | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const step = await planStep(askFn, ctx);
      return { ok: true, step, attempts: attempt };
    } catch (err) {
      const e = err as StepErrorLike;
      lastError = e.message;
      lastRaw = e.raw !== undefined ? e.raw : null;
      dbg(`planStep gagal (percobaan ${attempt}/${maxAttempts}):`, e.message.slice(0, 200));

      if (attempt === maxAttempts) break;
      if (onRetry) {
        try { onRetry(attempt, maxAttempts, e.message); } catch { /* onRetry gak boleh matiin retry */ }
      }

      // Kasih tau model APA yang salah dan gimana yang bener. Tanpa ini,
      // percobaan kedua cuma ngulang kesalahan yang sama.
      const prev = lastRaw ? `\n\nBALASAN KAMU TADI:\n${String(lastRaw).slice(0, 400)}` : '';
      ctx = {
        ...ctx,
        systemPromptOverride: [
          ctx.systemPromptOverride || '',
          `\n\n[SISTEM: Balasan sebelumnya GAGAL diparse. MASALAHNYA: ${lastError.split('\n')[0]}`,
          `Kamu WAJIB balas dengan format yang bener, mulai dengan baris REASONING: lalu ACTION: (satu dari: ${toolNames().join(', ')}).`,
          'JANGAN balas dengan kalimat pembuka, penjelasan, atau markdown. Langsung formatnya.' + prev + ']',
        ].join(''),
      };
    }
  }

  return { ok: false, lastError, attempts: maxAttempts, raw: lastRaw };
}

export function buildHistoryText(history: PlanHistoryEntry[]): string {
  if (history.length === 0) return '(belum ada langkah)';
  return history.map((h, i) => {
    if (h.action === 'read') {
      return `Langkah ${i + 1}: READ ${h.target}\n--- ISI FILE ---\n${h.content}\n--- END ---`;
    }
    if (h.action === 'list_dir') {
      return `Langkah ${i + 1}: LIST_DIR ${h.target}\n${h.listing}`;
    }
    if (h.action === 'chat') {
      return `Langkah ${i + 1}: CHAT — "${h.reply!.slice(0, 80)}${h.reply!.length > 80 ? '...' : ''}"`;
    }
    if (h.action === 'edit' || h.action === 'write' || h.action === 'append' || h.action === 'mkdir') {
      return `Langkah ${i + 1}: EDIT ${h.target} — ${h.approved ? 'diterapkan' : 'DITOLAK user'}`;
    }
    if (h.action === 'delete' || h.action === 'rename' || h.action === 'move') {
      const dest = h.dest ? ` → ${h.dest}` : '';
      return `Langkah ${i + 1}: ${h.action.toUpperCase()} ${h.target}${dest} — ${h.approved ? 'diterapkan' : 'DITOLAK user'}`;
    }
    // M50 BUGFIX: user_condition dan note HARUS dicek sebelum cabang `!h.approved`.
    // Sebelumnya entry user_condition (yang tidak punya field `approved`) jatuh ke
    // cabang penolakan dan tercetak sebagai `BASH "undefined" — DITOLAK user`,
    // sehingga hint recovery tidak pernah sampai ke model.
    if (h.action === 'user_condition') {
      return `Langkah ${i + 1}: [USER CONDITION] "${h.condition}" — agent wajib mempertimbangkan ini`;
    }
    if (h.action === 'note') {
      return `Langkah ${i + 1}: [CATATAN] "${h.text}"`;
    }
    if (h.action === 'glob') {
      const m = (h.matches as string[] | undefined) || [];
      const total = Number(h.total ?? m.length);
      return `Langkah ${i + 1}: GLOB "${h.pattern}" — ${total} file${m.length ? ':\n' + m.slice(0, 40).join('\n') + (m.length > 40 ? '\n...' : '') : ' (tidak ada yang cocok)'}`;
    }
    if (h.action === 'grep') {
      const mm = (h.matches as Array<{ file: string; line: number; text: string }> | undefined) || [];
      const shown = mm.slice(0, 30).map((m) => `${m.file}:${m.line}: ${m.text}`).join('\n');
      return `Langkah ${i + 1}: GREP "${h.pattern}" — ${Number(h.total ?? mm.length)} match${mm.length ? ':\n' + shown + (mm.length > 30 ? '\n...' : '') : ' (tidak ada yang cocok)'}`;
    }
    if (h.action === 'todo') {
      const items = (h.items as Array<{ text: string; done: boolean }> | undefined) || [];
      const done = items.filter((x) => x.done).length;
      return `Langkah ${i + 1}: TODO (${done}/${items.length} selesai)\n${items.map((it, k) => `${it.done ? '[x]' : '[ ]'} ${k + 1}. ${it.text}`).join('\n')}`;
    }
    if (h.action === 'ask_user') {
      return `Langkah ${i + 1}: ASK_USER "${h.question}" — jawaban user: "${h.answer || '(tidak dijawab)'}"`;
    }
    if (h.plugin === true) {
      const out = String(h.output ?? '');
      const body = out.length > 500 ? `${out.slice(0, 500)}... [truncated]` : out;
      return `Langkah ${i + 1}: ${String(h.action || 'plugin').toUpperCase()} (plugin) — ${h.error ? `ERROR: ${h.error}` : body || '(tanpa output)'}`;
    }
    if (!h.approved) {
      const cmd = h.command ? `BASH "${h.command}"` : `${String(h.action || 'aksi').toUpperCase()}`;
      return `Langkah ${i + 1}: ${cmd} — DITOLAK user`;
    }
    if (h.action === 'remember') {
      return `Langkah ${i + 1}: REMEMBER ${h.key} = "${h.value}"`;
    }
    if (h.action === 'mcp_call') {
      const truncated = h.result.length > 500 ? `${h.result.slice(0, 500)}... [truncated]` : h.result;
      return `Langkah ${i + 1}: MCP_CALL ${h.tool} — hasil:\n${truncated}`;
    }
    if (h.action === 'web_search') {
      const truncated = h.summary!.length > 800 ? `${h.summary!.slice(0, 800)}... [truncated]` : h.summary;
      return `Langkah ${i + 1}: WEB_SEARCH "${h.query}" (via ${h.provider || 'gagal'}) — hasil:\n${truncated}`;
    }
    if (h.action === 'web_fetch') {
      // Halaman cuaca/harga sering punya navigasi panjang di awal dan data
      // penting di bagian bawah. Ambil head + tail, jangan head doang.
      const truncated = h.summary!.length > 8000
        ? `${h.summary!.slice(0, 3800)}\n...[bagian tengah dipotong]...\n${h.summary!.slice(-3800)}`
        : h.summary;
      return `Langkah ${i + 1}: WEB_FETCH "${h.url}" — isi halaman:\n${truncated}`;
    }
    const stderrPart = h.result.stderr ? `, stderr: ${h.result.stderr.slice(0, 500)}` : '';
    return `Langkah ${i + 1}: BASH "${h.command}" — exit ${h.result.code}, stdout: ${h.result.stdout.slice(0, 300)}${stderrPart}`;
  }).join('\n');
}

export async function planStep(askFn: AskFn, {
  instruction, fileSnapshot, history, agentMd, recentMemory, availableTools, webSearchCount, systemPromptOverride,
}: PlanStepContext): Promise<PlanStep> {
  // systemPromptOverride dipakai oleh agent ber-role (lihat src/agents.js) untuk
  // MENAMBAH prompt spesifik role + pembatasan aksi.
  //
  // BUGFIX (M56): dulu `systemPromptOverride || SYSTEM_PROMPT` — kalau override
  // ada, SYSTEM_PROMPT (yang berisi DAFTAR ACTION VALID) HILANG TOTAL. Akibatnya
  // model mengarang action sendiri (mis. "ACTION: READ_FILE" bukan "read") dan
  // parser gagal. Sekarang override DIGABUNG dengan SYSTEM_PROMPT, bukan mengganti.
  // M92: muat plugin tool (sekali per proses) SEBELUM prompt di-build — biar
  // ACTION_FORMAT + parser ikut include tool plugin.
  await ensurePluginsLoaded();
  const systemPromptBase = getSystemPrompt();
  const gitBlock = formatGitContext();
  const gitSuffix = gitBlock ? `\n\n${gitBlock}` : '';
  const base = agentMd
    ? `${systemPromptBase}\n\n## Project Instructions (AGENT.md)\n${agentMd}${gitSuffix}`
    : `${systemPromptBase}${gitSuffix}`;
  const systemPrompt = systemPromptOverride
    ? `${base}\n\n${systemPromptOverride}`
    : base;

  const memoryText = recentMemory && recentMemory.length > 0
  ? recentMemory.map(m => `- [${m.key}]: ${m.value}`).join('\n')
  : '(belum ada memory tersimpan)';
  // M86 (WS-4 T3): MCP tools masuk prompt lewat formatter yang dibatasi
  // (jumlah tool / panjang deskripsi / total karakter) — sebelumnya map
  // mentah tanpa cap, schema besar bisa membanjiri konteks. Plus aturan
  // MCP-first: kalau ada tool MCP yang cocok, model WAJIB mcp_call.
  const toolsText = formatMcpToolsForPrompt(availableTools);
  const mcpRule = toolsText ? `\n${MCP_FIRST_RULE}\n` : '';
  const searchLimitWarning = (webSearchCount && webSearchCount >= 2)
    ? `\nPERINGATAN: Kamu sudah melakukan ${webSearchCount} kali web_search. Maksimal 2 kali. JANGAN pilih ACTION: web_search lagi. Pilih ACTION: done atau action lain.\n`
    : '';
  const userPrompt = `Task: ${instruction}: ${toolsText ? `\nMCP Tools yang tersedia:\n${toolsText}\n${mcpRule}` : ''}


 Isi file saat ini (kalau relevan):
   ---
   ${fileSnapshot}
   ---

 Memory dari sesi sebelumnya:
   ${memoryText}

History langkah sebelumnya di task ini:
   ${compactHistory(history).text}
${searchLimitWarning}
Kerjakan task tersebut sekarang — langsung pilih ACTION yang paling logis.`;

      dbg('userPrompt preview:', userPrompt.slice(0, 300) + '...');
  let raw = await askFn(systemPrompt, userPrompt);
  raw = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const reasoningMatch = raw.match(/REASONING:\s*(.*)/);
  const reasoning = reasoningMatch ? reasoningMatch[1].trim() : '';
  // M83: alternation action dari tool registry (bukan hardcode).
  const actionMatch = raw.match(new RegExp(`ACTION:\\s*(${actionPattern()})`));
       dbg('raw LLM response:', raw.slice(0, 500) + (raw.length > 500 ? '...[truncated]' : ''));

  if (!actionMatch) {
    throw stepError(`Respons LLM tidak punya ACTION yang valid.\n`, raw);
  }
  const action = actionMatch[1] as PlanActionName;

  if (action === 'done') {
    const summaryMatch = raw.match(/SUMMARY:\s*(.*)/);
    return { action, reasoning, summary: summaryMatch ? summaryMatch[1].trim() : '' };
  }

  if (action === 'bash') {
    const commandMatch = raw.match(/COMMAND:\s*(.*)/);
    if (!commandMatch) throw stepError(`ACTION bash tapi tidak ada COMMAND.\n`, raw);
    return { action, reasoning, command: commandMatch[1].trim() };
  }

  // M71 (WS-4 T1) — action python/node: kode ditulis di blok CODE:
  //   CODE: |
  //     import json
  //     print(json.dumps({...}))
  // Ambil sampai baris kosong/ACTION berikutnya. Label "CODE:" wajib —
  // tanpa itu LLM bisa mengarang kode di ACTION baris.
  if (action === 'python' || action === 'node') {
    // M83: terima juga bentuk `CODE: |` (YAML block scalar) — ini persis yang
    // ditulis di ACTION_FORMAT, sebelumnya regex ga nerima pipe-nya.
    const codeMatch = raw.match(/CODE:\s*\|?\s*\n([\s\S]*)/);
    if (!codeMatch) throw stepError(`ACTION ${action} tapi tidak ada CODE.\n`, raw);
    const source = codeMatch[1]
      .replace(/\n\s*(ACTION|REASONING|SUMMARY):.*$/s, '')
      .trim();
    if (!source) throw stepError(`ACTION ${action} tapi CODE kosong.\n`, raw);
    return { action, reasoning, code: source };
  }

  if (action === 'read') {
    const targetMatch = raw.match(/TARGET:\s*(.*)/);
    if (!targetMatch) throw stepError(`ACTION read tapi tidak ada TARGET.\n`, raw);
    const offsetMatch = raw.match(/OFFSET:\s*(-?\d+)/);
    const limitMatch = raw.match(/LIMIT:\s*(-?\d+)/);
    const step: PlanStep = { action, reasoning, target: targetMatch[1].trim() };
    // Nilai gak masuk akal (negatif / nol) DIBUANG, bukan dipaksa jadi angka
    // aneh — biar readFileRange pakai default-nya sendiri. Batas atas 2000
    // baris biar satu halaman gak pernah membanjiri konteks.
    const offsetRaw = offsetMatch ? Number(offsetMatch[1]) : NaN;
    const limitRaw = limitMatch ? Number(limitMatch[1]) : NaN;
    if (Number.isFinite(offsetRaw) && offsetRaw > 0) step.offset = offsetRaw;
    if (Number.isFinite(limitRaw) && limitRaw > 0) step.limit = Math.min(limitRaw, 2000);
    return step;
  }

  if (action === 'list_dir') {
    const targetMatch = raw.match(/TARGET:\s*(.*)/);
    return { action, reasoning, target: targetMatch ? targetMatch[1].trim() : '.' };
  }

  // Aksi destruktif. DEST cuma dipakai rename/move — kalau gak ada, throw
  // sekarang (murah) daripada nanti pas udah mau eksekusi.
  if (action === 'delete' || action === 'rename' || action === 'move') {
    const targetMatch = raw.match(/TARGET:\s*(.*)/);
    if (!targetMatch) throw stepError(`ACTION ${action} tapi tidak ada TARGET.\n`, raw);
    const step: PlanStep = { action, reasoning, target: targetMatch[1].trim() };
    if (action !== 'delete') {
      const destMatch = raw.match(/DEST:\s*(.*)/);
      if (!destMatch) throw stepError(`ACTION ${action} butuh DEST (tujuan).\n`, raw);
      step.dest = destMatch[1].trim();
    }
    return step;
  }

  if (action === 'remember') {
    const keyMatch = raw.match(/KEY:\s*(.*)/);
    const valueMatch = raw.match(/VALUE:\s*(.*)/);
  if (!keyMatch || !valueMatch) throw stepError(`ACTION remember tapi KEY/VALUE tidak lengkap.\n`, raw);
    return { action, reasoning, key: keyMatch[1].trim(), value: valueMatch[1].trim() };
  }

  if (action === 'mcp_call') {
  const toolMatch = raw.match(/TOOL:\s*(.*)/);
  const paramsMatch = raw.match(/PARAMS:\s*(\{[\s\S]*\})/);
  if (!toolMatch) throw stepError(`ACTION mcp_call tapi tidak ada TOOL.\n`, raw);
  let toolArgs: Record<string, unknown> = {};
  if (paramsMatch) {
    try { toolArgs = JSON.parse(paramsMatch[1].trim()); }
    catch { throw stepError(`PARAMS bukan JSON valid: ${paramsMatch[1]}`); }
  }
  return { action, reasoning, tool: toolMatch[1].trim(), toolArgs };
}

  if (action === 'web_search') {
    const queryMatch = raw.match(/QUERY:\s*(.*)/);
    if (!queryMatch) throw stepError(`ACTION web_search tapi tidak ada QUERY.\n`, raw);
    return { action, reasoning, query: queryMatch[1].trim() };
  }

  if (action === 'web_fetch') {
    const urlMatch = raw.match(/URL:\s*(https?:\/\/\S+)/i);
    if (!urlMatch) throw stepError(`ACTION web_fetch tapi tidak ada URL.\n`, raw);
    return { action, reasoning, url: urlMatch[1].trim() };
  }

  if (action === 'glob') {
    const patternMatch = raw.match(/PATTERN:\s*(.*)/);
    if (!patternMatch || !patternMatch[1].trim()) throw stepError('ACTION glob tapi tidak ada PATTERN.\n', raw);
    const pathMatch = raw.match(/PATH:\s*(.*)/);
    const step: PlanStep = { action, reasoning, pattern: patternMatch[1].trim() };
    if (pathMatch && pathMatch[1].trim()) step.path = pathMatch[1].trim();
    return step;
  }

  if (action === 'grep') {
    const patternMatch = raw.match(/PATTERN:\s*(.*)/);
    if (!patternMatch || !patternMatch[1].trim()) throw stepError('ACTION grep tapi tidak ada PATTERN.\n', raw);
    const step: PlanStep = { action, reasoning, pattern: patternMatch[1].trim() };
    const pathMatch = raw.match(/PATH:\s*(.*)/);
    if (pathMatch && pathMatch[1].trim()) step.path = pathMatch[1].trim();
    const incMatch = raw.match(/INCLUDE:\s*(.*)/);
    if (incMatch && incMatch[1].trim()) step.include = incMatch[1].trim();
    return step;
  }

  // M110 — action gh: GitHub CLI (read-only + write lewat approval).
  if (action === 'gh') {
    const subMatch = raw.match(/SUB:\s*([a-z_]+)/i);
    if (!subMatch || !subMatch[1].trim()) throw stepError('ACTION gh tapi tidak ada SUB.\n', raw);
    const sub = subMatch[1].trim().toLowerCase();
    const targetMatch = raw.match(/TARGET:\s*(.*)/);
    const titleMatch = raw.match(/TITLE:\s*(.*)/);
    const bodyMatch = raw.match(/BODY:\s*([\s\S]*?)(?:\n[A-Z_]{3,}:|$)/);
    const step: PlanStep = { action, reasoning, sub };
    if (targetMatch && targetMatch[1].trim()) step.target = targetMatch[1].trim();
    if (titleMatch && titleMatch[1].trim()) step.title = titleMatch[1].trim();
    if (bodyMatch && bodyMatch[1].trim()) step.body = bodyMatch[1].trim();
    return step;
  }

  if (action === 'todo') {
    const idx = raw.search(/ITEMS:/);
    if (idx === -1) throw stepError('ACTION todo tapi tidak ada ITEMS.\n', raw);
    let block = raw.slice(idx + 'ITEMS:'.length).replace(/^\s*\|?\s*\r?\n?/, '');
    block = block.split(/\r?\n(?=[A-Z][A-Z_]{2,}:\s)/)[0];
    const todos = parseTodoItems(block);
    if (!todos.length) throw stepError('ACTION todo tapi ITEMS kosong.\n', raw);
    return { action, reasoning, todos };
  }

  if (action === 'ask_user') {
    const qMatch = raw.match(/QUESTION:\s*(.*)/);
    if (!qMatch || !qMatch[1].trim()) throw stepError('ACTION ask_user tapi tidak ada QUESTION.\n', raw);
    const optMatch = raw.match(/OPTIONS:\s*(.*)/);
    const options = optMatch ? optMatch[1].split('|').map((s) => s.trim()).filter(Boolean) : [];
    const step: PlanStep = { action, reasoning, question: qMatch[1].trim(), options };
    return step;
  }

  if (action === 'make_tool') {
    const nameMatch = raw.match(/NAME:\s*([a-z][a-z0-9_]+)/i);
    if (!nameMatch) throw stepError('ACTION make_tool tapi tidak ada NAME (snake_case).\n', raw);
    const summaryMatch = raw.match(/SUMMARY:\s*(.*)/i);
    const descMatch = raw.match(/DESCRIPTION:\s*([\s\S]*?)(?:\n[A-Z_]+:|$)/);
    const codeMatch = raw.match(/CODE:\s*\|\s*\n([\s\S]*?)(?:\n[A-Z_]+:|$)/);
    if (!codeMatch) throw stepError('ACTION make_tool tapi tidak ada CODE (blok setelah CODE: |).\n', raw);
    return {
      action, reasoning,
      target: nameMatch[1].trim(),
      value: summaryMatch ? summaryMatch[1].trim() : '',
      content: codeMatch[1].trim(),
      new_content: descMatch ? descMatch[1].trim() : '',
    };
  }

  // M92: plugin action — argumen generik dari semua field KEY: VALUE.
  if (isPluginAction(action)) {
    return { action, reasoning, args: parsePluginArgs(raw) };
  }

  if (action === 'chat') {
    const replyMatch = raw.match(/REPLY:\s*([\s\S]*)/);
    return { action, reasoning, reply: replyMatch ? replyMatch[1].trim() : '' };
  }

  if (action === 'delegate') {
    const agentMatch = raw.match(/AGENT:\s*(.*)/);
    const taskMatch = raw.match(/TASK:\s*([\s\S]*?)(?:\n[A-Z_]+:|$)/);
    if (!agentMatch || !agentMatch[1].trim()) throw stepError('ACTION delegate tapi tidak ada AGENT (qwen|claude|agy).\n', raw);
    if (!taskMatch || !taskMatch[1].trim()) throw stepError('ACTION delegate tapi tidak ada TASK.\n', raw);
    return { action, reasoning, agent: agentMatch[1].trim(), task: taskMatch[1].trim() };
  }

  if (action === 'write' || action === 'append') {
    const targetMatch = raw.match(/TARGET:\s*(.*)/);
    const startIdx = raw.indexOf('===CONTENT_START===');
    const endIdx = raw.indexOf('===CONTENT_END===');
    if (!targetMatch || startIdx === -1 || endIdx <= startIdx) throw stepError(`ACTION ${action} tapi format TARGET/CONTENT tidak lengkap.\n`, raw);
    const content = raw.slice(startIdx + '===CONTENT_START==='.length, endIdx).replace(/^\n/, '').replace(/\n$/, '');
    return { action, reasoning, target: targetMatch[1].trim(), content };
  }

  if (action === 'mkdir') {
    const targetMatch = raw.match(/TARGET:\s*(.*)/);
    if (!targetMatch) throw stepError('ACTION mkdir tapi tidak ada TARGET.\n', raw);
    return { action, reasoning, target: targetMatch[1].trim() };
  }

  // action === 'edit'
  const targetMatch = raw.match(/TARGET:\s*(.*)/);
  const startIdx = raw.indexOf('===CONTENT_START===');
  const endIdx = raw.indexOf('===CONTENT_END===');
  if (!targetMatch || startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    throw stepError(`ACTION edit tapi format TARGET/CONTENT tidak lengkap.\n`, raw);
  }
  const newContent = raw
    .slice(startIdx + '===CONTENT_START==='.length, endIdx)
    .replace(/^\n/, '')
    .replace(/\n$/, '');

  return { action, reasoning, target: targetMatch[1].trim(), new_content: newContent };
}
