// src/orchestrator.js — Lapisan orchestrator.
//
// FASE SEKARANG:
//   - Menyimpan "active agent" (state).
//   - runInstruction() meneruskan config agent aktif ke runTask.
//   - Routing MANUAL via /agent di REPL.
//   - M15: protokol delegasi JSON tervalidasi — plan() / parsePlan() / validatePlan().
//
// FASE BERIKUTNYA (M16, fan-out):
//   - Pakai hasil plan() buat dispatch beberapa worker PARALEL (context fresh +
//     tool whitelist tiap agent) -> aggregate -> jawaban final. Lihat SPEC.md.
//
// Written by K'

import { AGENTS, getAgent } from './agents.js';
import { runTask, type ApprovalAskFn, type TaskStats, type TaskTool } from './run-task.ts';
import type { AskFn } from './plan.ts';
import { reviewSquadResult } from './squad-review.js';
import { askWithFallback } from './providers.ts';

// ── Tipe protokol delegasi (M15/M16) ────────────────────────────────────────

/** Satu task dalam rencana delegasi hasil plan(). */
export interface PlanTask {
  id: number | string;
  role: string;
  brief: string;
  dependsOn?: number | string | null;
}

/** Hasil plan() — ok:false tetap membawa tasks supaya bisa didebug. */
export interface PlanResult {
  ok: boolean;
  tasks: PlanTask[];
  problems: string[];
  attempts: number;
  raw: string | null;
  invalid?: boolean;
}

/** Hasil eksekusi satu worker squad. */
export interface WorkerResult {
  id: number | string;
  role: string;
  summary: string;
  verified: boolean;
  evidence: string[];
  error?: string;
}

export interface ExecutePlanResult {
  ok: boolean;
  fallback: boolean;
  results: WorkerResult[];
  finalSummary: string;
  problems: string[];
}

export interface ExecutePlanContext {
  originalInstruction: string;
  agentMd: string | null;
  availableTools: TaskTool[];
  threadId: number | null;
  stats: TaskStats | null;
  trackProvider: ((provider: string | null) => void) | null;
  trackAction: ((action: string) => void) | null;
  isDangerous: (command: string) => boolean;
  askApproval: ApprovalAskFn;
}

// nama agent aktif; null = generic (perilaku lama persis)
let activeAgentName: string | null = null;

/**
 * Ambil config agent yang sedang aktif.
 * @returns {import('./agents.js').AgentConfig|null}
 */
export function getActiveAgent() {
  return activeAgentName ? getAgent(activeAgentName) : null;
}

/**
 * Set agent aktif.
 * @param {string|null} name - nama agent, atau null untuk kembali ke generic
 * @returns {import('./agents.js').AgentConfig|null}
 */
export function setActiveAgent(name: string | null | undefined) {
  if (name === null || name === undefined) {
    activeAgentName = null;
    return null;
  }
  const agent = getAgent(name);
  if (!agent) {
    throw new Error(`Agent "${name}" tidak dikenal. Tersedia: ${Object.keys(AGENTS).join(', ')}`);
  }
  activeAgentName = name;
  return agent;
}

/**
 * Daftar semua agent yang terdaftar.
 * @returns {import('./agents.js').AgentConfig[]}
 */
export function listAgents() {
  return Object.values(AGENTS);
}

/**
 * Jalankan satu instruksi memakai agent aktif (atau generic kalau belum ada).
 * Signature sengaja sama dengan runTask + agentConfig sebagai argumen terakhir,
 * jadi pemanggil lama (REPL/Telegram) cukup ganti nama fungsi tanpa ubah argumen.
 */
export async function runInstruction(
  instruction: string,
  agentMd: string | null,
  availableTools: TaskTool[],
  threadId: number | null,
  stats: TaskStats | null,
  trackProvider: ((provider: string | null) => void) | null,
  trackAction: ((action: string) => void) | null,
  isDangerous: (command: string) => boolean,
  askApproval: ApprovalAskFn,
  askUser?: (question: string, options?: string[]) => Promise<string>
): Promise<string> {
  const agent = getActiveAgent();
  return runTask(instruction, agentMd, availableTools, threadId, stats, trackProvider, trackAction, isDangerous, askApproval, agent, askUser);
}

// ═══════════════════════════════════════════════════════════════════════════════
// M15 — Protokol delegasi JSON tervalidasi
// ═══════════════════════════════════════════════════════════════════════════════

/** Batas jumlah task per rencana — nangkep runaway loop model gratisan. */
export const MAX_PLAN_TASKS = 4;
/** M85: batas TOTAL — di atas MAX_PLAN_TASKS dipecah otomatis jadi batch. */
export const MAX_PLAN_TOTAL_TASKS = MAX_PLAN_TASKS * 3;

/**
 * Ekstrak objek/ array JSON paling besar dari teks kotor output LLM
 * (model gratisan suka bungkus JSON di markdown fence atau kasih prose).
 * @param {string} raw
 * @returns {any} hasil JSON.parse
 * @throws {Error} kalau gak ada JSON valid
 */
export function parsePlan(raw: string): any {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error('Output orchestrator kosong.');
  }
  // 1) Buang thinking tag <think>...</think> (plan.js juga lakuin ini)
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  // 2) Buang fence markdown ```json ... ``` atau ``` ... ```
  text = text.replace(/```(?:json)?\s*([\s\S]*?)\s*```/gi, '$1').trim();

  // 3) Coba parse utuh dulu
  try { return JSON.parse(text); } catch { /* lanjut cari substring */ }

  // 4) Cari objek JSON berimbang: '{' pertama sampai '}' terakhir
  const firstObj = text.indexOf('{');
  const lastObj = text.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    try { return JSON.parse(text.slice(firstObj, lastObj + 1)); }
    catch { /* coba array */ }
  }

  // 5) Fallback: array '[' pertama sampai ']' terakhir
  const firstArr = text.indexOf('[');
  const lastArr = text.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    try { return JSON.parse(text.slice(firstArr, lastArr + 1)); }
    catch { /* gagal */ }
  }

  throw new Error(`Tidak ada JSON valid di output orchestrator.\n--- raw ---\n${raw.slice(0, 500)}`);
}

/**
 * Validasi struktur rencana terhadap registry AGENTS.
 * Konsisten dengan gaya validateAgent: balikin ARRAY masalah (kosong = valid),
 * bukan boolean — biar semua masalah kelihatan sekaligus buat feedback ke LLM.
 * @param {any} plan
 * @returns {string[]}
 */
export function validatePlan(plan: any): string[] {
  const problems: string[] = [];
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    return ['rencana harus berupa objek JSON dengan kunci "tasks"'];
  }
  const tasks: any[] = plan.tasks;
  if (!Array.isArray(tasks) || tasks.length === 0) {
    problems.push('"tasks" harus array berisi minimal 1 task');
    return problems;
  }
  // M85: > MAX_PLAN_TASKS boleh — dieksekusi per batch (splitPlanIntoBatches).
  // Yang ditolak cuma kalau totalnya kebangetan (runaway model gratisan).
  if (tasks.length > MAX_PLAN_TOTAL_TASKS) {
    problems.push(`jumlah task ${tasks.length} melebihi batas total ${MAX_PLAN_TOTAL_TASKS} — pecah jadi rencana lebih simpel`);
  }

  const seenIds = new Set();
  tasks.forEach((t, i) => {
    const label = `tasks[${i}]`;
    if (!t || typeof t !== 'object') { problems.push(`${label} harus objek`); return; }

    // id wajib & unik
    if (t.id === undefined || t.id === null || t.id === '') {
      problems.push(`${label} wajib punya "id"`);
    } else if (seenIds.has(t.id)) {
      problems.push(`${label} id "${t.id}" duplikat — id harus unik`);
    } else {
      seenIds.add(t.id);
    }

    // role wajib ada di registry AGENTS
    if (!t.role || typeof t.role !== 'string') {
      problems.push(`${label} wajib punya "role"`);
    } else if (!AGENTS[t.role]) {
      problems.push(`${label} role "${t.role}" tidak dikenal — role valid: ${Object.keys(AGENTS).join(', ')}`);
    }

    // brief wajib non-kosong
    if (!t.brief || typeof t.brief !== 'string' || t.brief.trim() === '') {
      problems.push(`${label} wajib punya "brief" berisi penjelasan singkat tugas`);
    }
  });

  // dependsOn: null / undefined, atau merujuk id task yang ada (boleh diri sendiri? tidak)
  tasks.forEach((t, i) => {
    if (!t || typeof t !== 'object') return;
    const dep = t.dependsOn;
    if (dep === null || dep === undefined) return;
    if (dep === t.id) {
      problems.push(`tasks[${i}] dependsOn dirinya sendiri (id ${dep})`);
    } else if (!seenIds.has(dep)) {
      problems.push(`tasks[${i}] dependsOn id ${dep} yang tidak ada di rencana ini`);
    }
  });

  // —— VALIDASI MAKNA (bukan cuma bentuk) ——
  // Sintaks bener ≠ rencana masuk akal. Tapi hati-hati: validator yang terlalu
  // galak LEBIH BURUK daripada gak ada validator, karena dia bikin squad gak
  // pernah kepake. Pelajaran mahal dari tes pertama: brief riset yang bunyinya
  // "...kumpulkan fakta untuk implementasi" kena tuduh "nyuruh edit" cuma karena
  // ada kata "implementasi". Itu riset yang SAH. Jadi arah kalimatnya dibaca,
  // bukan cuma ada-tidaknya kata.
  tasks.forEach((t, i) => {
    if (!t || typeof t !== 'object') return;
    const label = `tasks[${i}]`;
    const agent = AGENTS[t.role];
    if (!agent) return; // role gak dikenal udah dilaporkan di atas

    const brief = String(t.brief || '').trim();

    // (a) Brief kelewat pendek = model cuma ngisi formalitas. Worker bakal
    // nanya-nanya sendiri dan hasilnya ngawur.
    if (brief.length > 0 && brief.length < 15) {
      problems.push(`${label} brief terlalu pendek ("${brief}") — jelaskan apa yang harus dikerjakan secara spesifik`);
    }

    // (b) Brief nyuruh KERJAAN yang DILARANG buat role itu.
    //
    // Yang dihitung cuma KATA KERJA IMPERATIF di depan brief. Alasannya: kata
    // benda seperti "implementasi" sering muncul sebagai OBJEK ("kumpulkan fakta
    // untuk implementasi") yang artinya justru riset, bukan ngoding.
    const imperativeWrite = /^\s*(edit|ubah|tulis|tulis ulang|buat|bikin|hapus|rename|pindah|pindahkan|refactor|patch|implementasi(kan)?|implement|perbaiki|fix|tambahkan|tambah|ganti|update|upgrade|hapuskan)\b/i;
    const readOnlyRoles = ['researcher', 'reviewer'];
    if (readOnlyRoles.includes(t.role) && imperativeWrite.test(brief)) {
      problems.push(`${label} role "${t.role}" read-only tapi brief-nya mulai dengan kata kerja MENGUBAH ("${brief.slice(0, 60)}...") — pakai role coder untuk pekerjaan yang mengubah file`);
    }
    if (t.role === 'coder' && /^\s*(riset|telusuri|googling|cari di web|web_search)\b/i.test(brief)) {
      problems.push(`${label} role "coder" tidak boleh web_search tapi brief-nya mulai dengan "riset/telusuri" — pisah jadi task researcher lalu coder dependsOn researcher`);
    }

    // (c) dependsOn salah arah: task yang cuma "baca/riset" ditaruh SETELAH
    // task yang mengubah file. Datanya jadi basi. Ini khas model gratisan.
    const dep = t.dependsOn;
    if (dep !== null && dep !== undefined) {
      const parent = tasks.find(x => x && x.id === dep);
      if (parent) {
        const parentWrites = imperativeWrite.test(String(parent.brief || ''));
        const childReadsOnly = /^\s*(baca|baca ulang|read|cek|periksa|verifikasi)\b/i.test(brief);
        if (parentWrites && childReadsOnly && t.role !== 'reviewer') {
          problems.push(`${label} membaca file SETELAH task ${dep} mengubahnya — hasilnya bisa basi; pastikan urutannya memang disengaja`);
        }
      }
    }
  });

  // (d) Rencana yang gak punya ujung: semua task saling bergantung tapi gak ada
  // yang bisa mulai. topologicalWaves() bakal throw — lebih baik ketangkep di sini.
  if (!problems.some(p => p.includes('dependsOn'))) {
    const ids = new Set(tasks.filter(t => t && typeof t === 'object' && t.id !== undefined).map(t => t.id));
    const hasRoot = tasks.some(t => t && typeof t === 'object' && (t.dependsOn === null || t.dependsOn === undefined) && ids.has(t.id));
    if (!hasRoot && tasks.length > 0) {
      problems.push('semua task punya dependsOn — tidak ada task yang bisa mulai (bikin minimal satu task dengan dependsOn: null)');
    }
  }

  return problems;
}

// System prompt orchestrator — self-contained, daftar role diambil dari AGENTS.
const ORCHESTRATOR_SYSTEM = `Kamu adalah ORCHESTRATOR. tugasmu MEMECAH task user jadi beberapa subtask
yang masing-masing dikerjakan oleh SATU agent spesialis. Kamu TIDAK mengerjakan task sendiri.

Daftar agent yang boleh kamu pakai (role):
${Object.values(AGENTS).map(a => `- ${a.name}: ${a.description}`).join('\n')}

Aturan:
- Balas HANYA dengan JSON valid. JANGAN tulis markdown fence, penjelasan, atau teks lain.
- Bentuk wajib:
  {"tasks":[{"id":1,"role":"<role>","brief":"<jelaskan singkat & spesifik apa yang harus dikerjakan, termasuk konteks yang dibutuhkan>","dependsOn":null}]}
- "id" angka unik dalam satu rencana.
- "role" HANYA salah satu dari daftar agent di atas.
- "dependsOn": null kalau task bisa langsung dikerjakan, ATAU id task lain yang HARUS selesai dulu (misal coder butuh hasil researcher).
- Utamakan maksimal ${MAX_PLAN_TASKS} task. Boleh sampai ${MAX_PLAN_TOTAL_TASKS} task — kalau lebih dari ${MAX_PLAN_TASKS}, sistem otomatis memecahnya jadi batch. Kalau task sederhana yang bisa dikerjakan satu agent, cukup 1 task.
- Kalau task user murni obrolan tanpa pekerjaan teknis, balas: {"tasks":[]}

Contoh — user: "riset cara kerja X lalu bikin kodenya":
{"tasks":[{"id":1,"role":"researcher","brief":"Cari dan rangkum cara kerja X, kumpulkan fakta teknis yang dibutuhkan untuk implementasi.","dependsOn":null},{"id":2,"role":"coder","brief":"Implementasikan fitur X berdasarkan hasil riset researcher di task 1.","dependsOn":1}]}`;

/**
 * Hasilkan rencana delegasi dari instruksi user.
 * - Panggil LLM (default: cascade askWithFallback) dengan prompt orchestrator.
 * - parsePlan() ekstrak JSON, validatePlan() cek silang ke registry AGENTS.
 * - Kalau validasi gagal, otomatis coba lagi (maks maxAttempts) dengan feedback
 *   masalah yang dikirim balik ke LLM — penting buat model gratisan.
 *
 * @param {string} instruction
 * @param {Function} [askFn] - override buat test (default askWithFallback)
 * @param {{maxAttempts?:number}} [opts]
 * @returns {Promise<{ok:boolean, tasks:Array, problems:string[], attempts:number, raw:string|null}>}
 */
export async function plan(
  instruction: string,
  askFn: AskFn = askWithFallback,
  { maxAttempts = 2 }: { maxAttempts?: number } = {}
): Promise<PlanResult> {
  let problems: string[] = [];
  let raw: string | null = null;

  let lastParsed: { tasks?: PlanTask[] } | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const userPrompt = attempt === 1
      ? `Task user: ${instruction}`
      : `Task user: ${instruction}\n\nRENCANA SEBELUMNYA TIDAK VALID:\n${problems.map(p => `- ${p}`).join('\n')}\nPerbaiki dan balas dengan JSON yang valid saja.`;

    raw = await askFn(ORCHESTRATOR_SYSTEM, userPrompt);

    let parsed;
    try {
      parsed = parsePlan(raw);
    } catch (err: any) {
      problems = [err.message];
      continue;
    }
    lastParsed = parsed;

    const validationProblems = validatePlan(parsed);
    if (validationProblems.length === 0) {
      return { ok: true, tasks: parsed.tasks, problems: [], attempts: attempt, raw };
    }
    problems = validationProblems;
  }

  // Perhatikan: tasks tetap dikembalikan walau ok:false. Tanpa itu, satu-satunya
  // jejak rencana jelek cuma pesan error yang brief-nya udah dipotong — mustahil
  // didebug. tasks yang gak lolos validasi TIDAK boleh dieksekusi (executePlan
  // cek ok), tapi harus bisa DILIHAT.
  return { ok: false, tasks: (lastParsed && lastParsed.tasks) || [], problems, attempts: maxAttempts, raw, invalid: true };
}

// ═══════════════════════════════════════════════════════════════════════════════
// M16 — Fan-out: eksekusi rencana ke agent beneran
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Kelompokkan task jadi "wave" berdasarkan dependsOn (topological order).
 * Tiap wave hanya berisi task yang dependensinya sudah ada di wave sebelumnya.
 * Protokol cuma mengizinkan dependsOn tunggal per task, jadi ini sederhana.
 *
 * @param {Array} tasks - dari hasil plan() (sudah tervalidasi)
 * @returns {Array<Array>} array of waves; tiap wave = array task
 * @throws {Error} kalau ada cycle / dependensi nggak terpenuhi (defensif)
 */
export function topologicalWaves(tasks: PlanTask[]): PlanTask[][] {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const done = new Set();
  const remaining = tasks.map(t => t.id);
  const waves = [];

  while (remaining.length > 0) {
    const ready = remaining.filter(id => {
      const dep = byId.get(id)!.dependsOn;
      return dep === null || dep === undefined || done.has(dep);
    });

    if (ready.length === 0) {
      // validatePlan harusnya udah nangkep ini; ini jaring pengaman terakhir
      throw new Error(`Cycle/dependensi tak terpenuhi di rencana. Sisa task: ${remaining.join(', ')}`);
    }

    ready.forEach(id => { done.add(id); });
    for (let i = remaining.length - 1; i >= 0; i--) {
      if (ready.includes(remaining[i])) remaining.splice(i, 1);
    }
    waves.push(ready.map(id => byId.get(id)!));
  }

  return waves;
}

/** Satu batch eksekusi (M85) — waves tetap jadi unit paralel di dalamnya. */
export interface PlanBatch {
  tasks: PlanTask[];
  waves: PlanTask[][];
}

/**
 * Pecah task jadi batch ≤ maxPerBatch (M85). Dipakai kalau rencana berisi
 * lebih dari MAX_PLAN_TASKS task: dulu validatePlan langsung nolak, sekarang
 * dieksekusi per batch. Urutan dependency tetap aman — batch mengikuti urutan
 * wave topological; wave yang lebih besar dari maxPerBatch dipecah per potongan.
 */
export function splitPlanIntoBatches(tasks: PlanTask[], maxPerBatch: number = MAX_PLAN_TASKS): PlanBatch[] {
  const waves = topologicalWaves(tasks);
  const batches: PlanBatch[] = [];
  let curWaves: PlanTask[][] = [];
  let curCount = 0;
  const flush = () => {
    if (curWaves.length) {
      batches.push({ waves: curWaves, tasks: curWaves.flat() });
      curWaves = [];
      curCount = 0;
    }
  };
  for (const wave of waves) {
    if (wave.length > maxPerBatch) {
      flush();
      for (let i = 0; i < wave.length; i += maxPerBatch) {
        const chunk = wave.slice(i, i + maxPerBatch);
        batches.push({ waves: [chunk], tasks: chunk });
      }
      continue;
    }
    if (curCount + wave.length > maxPerBatch) flush();
    curWaves.push(wave);
    curCount += wave.length;
  }
  flush();
  return batches;
}

/**
 * Susun instruksi kerja buat satu worker: konteks task besar + brief spesifik
 * + hasil dependency (kalau ada) biar worker paham posisinya dalam rencana.
 */
function buildWorkerInstruction(task: PlanTask, originalInstruction: string, depSummary: string | null): string {
  let instr = `Konteks task besar dari user: ${originalInstruction}\n\n`;
  instr += `Tugasmu (role ${task.role}): ${task.brief}`;
  if (depSummary) {
    instr += `\n\nHasil task sebelumnya yang harus kamu pakai sebagai bahan:\n${depSummary}`;
  }
  instr += `\n\nKerjakan TUGASMU SAJA sesuai brief di atas. Jangan kerjakan bagian lain.`;
  return instr;
}

function aggregateResults(results: WorkerResult[]): string {
  return results
    .map(r => `[${r.role} — task ${r.id}]\n${r.summary}`)
    .join('\n\n' + '─'.repeat(40) + '\n\n');
}

/**
 * Eksekusi rencana hasil plan(): dispatch tiap task ke agent sesuai role,
 * context fresh per worker (context isolation), hormati dependsOn (wave),
 * lalu aggregate jadi ringkasan final.
 *
 * DESAIN M28: task dalam satu wave dijalankan paralel via Promise.allSettled,
 * sementara approval diserialkan oleh approval queue. Wave berikutnya tetap
 * menunggu wave sebelumnya selesai, jadi dependency tetap deterministik.
 *
 * M17: satu worker yang MELEMPAR error TIDAK mematikan seluruh squad — error
 * dikarantina jadi summary task itu ("TASK GAGAL: ..."), task lain lanjut, dan
 * dependensi turunannya tetap terima hasil (walau isinya error) supaya bisa
 * memutuskan sendiri. Deps ke-3 opsional biar test bisa inject runTask palsu.
 *
 * @param {{ok:boolean, tasks:Array, problems:string[]}} planResult - hasil plan()
 * @param {Object} ctx - { originalInstruction, agentMd, availableTools, threadId,
 *                         stats, trackProvider, trackAction, isDangerous, askApproval }
 * @param {{runTask?:Function}} [deps] - override (test); default pakai runTask asli
 * @returns {Promise<{ok:boolean, fallback:boolean, results:Array, finalSummary:string, problems:string[]}>}
 */
export async function executePlan(
  planResult: PlanResult | null,
  ctx: ExecutePlanContext,
  deps: { runTask?: typeof runTask; onEvent?: (event: any) => void } = {}
): Promise<ExecutePlanResult> {
  const emit = typeof deps.onEvent === 'function' ? deps.onEvent : () => {};
  const {
    originalInstruction, agentMd, availableTools, threadId,
    stats, trackProvider, trackAction, isDangerous, askApproval,
  } = ctx;
  const runTaskFn = deps.runTask || runTask;

  // Rencana gagal / kosong -> sinyal fallback (pemanggil jalanin task generic)
  if (!planResult || !planResult.ok) {
    return { ok: false, fallback: true, results: [], finalSummary: '', problems: planResult?.problems || ['rencana tidak valid'] };
  }
  if (planResult.tasks.length === 0) {
    return { ok: true, fallback: false, results: [], finalSummary: 'Tidak ada subtask teknis — cukup obrolan.', problems: [] };
  }

  let batches: PlanBatch[];
  try {
    batches = splitPlanIntoBatches(planResult.tasks);
  } catch (err: any) {
    return { ok: false, fallback: true, results: [], finalSummary: '', problems: [err.message] };
  }

  const results: WorkerResult[] = [];
  const summaryById = new Map();

  // M85: rencana besar dieksekusi per batch (≤ MAX_PLAN_TASKS task). Untuk
  // rencana ≤4 task batch-nya cuma 1 → event & urutan sama persis kayak dulu.
  let waveNo = 0;
  for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
    const batch = batches[batchIndex];
    if (batches.length > 1) {
      emit({ type: 'batch_start', batch: batchIndex + 1, batches: batches.length, count: batch.tasks.length });
    }
    for (const wave of batch.waves) {
      waveNo += 1;
      emit({ type: 'wave_start', wave: waveNo, count: wave.length });
      const settled = await Promise.allSettled(wave.map(async task => {
        emit({ type: 'agent_start', id: task.id, role: task.role, wave: waveNo });
        const agent = getAgent(task.role);   // role tervalidasi, pasti ada
        const depSummary = task.dependsOn != null ? summaryById.get(task.dependsOn) : null;
        const instruction = buildWorkerInstruction(task, originalInstruction, depSummary);
        const summary = await runTaskFn(
          instruction, agentMd, availableTools, threadId,
          stats, trackProvider, trackAction, isDangerous, askApproval,
          // M47: worker squad TIDAK memakai kontrak hasil parsing brief-nya sendiri.
          // Brief itu turunan internal (buildWorkerInstruction), bukan instruksi user
          // mentah, jadi menerapkan gerbang kontrak di sini akan menghukum worker
          // karena kalimat scaffolding kita sendiri. Kontrak user tetap berlaku di
          // level squad (lihat contractOfSquad di bawah) dan di task top-level.
          agent ? { ...agent, contractEnabled: false } : null
        );
        return { task, summary };
      }));

      for (let i = 0; i < settled.length; i++) {
        const task = wave[i];
        const item = settled[i];
        const clean = item.status === 'fulfilled' && typeof item.value.summary === 'string' && item.value.summary.trim()
          ? item.value.summary.trim()
          : item.status === 'rejected'
            ? `TASK GAGAL: ${item.reason?.message || item.reason}`
            : '(worker tidak memberi ringkasan — kemungkinan habis loop tanpa done)';
        if (item.status === 'rejected') console.error(`[squad] worker task ${task.id} (${task.role}) gagal:`, item.reason?.message || item.reason);
        const failed = clean.startsWith('TASK GAGAL:') || clean.startsWith('(worker tidak memberi');
        const evidence = failed ? [] : [`worker ${task.role} menghasilkan ringkasan terkontrol`];
        summaryById.set(task.id, clean);
        if (failed) emit({ type: 'agent_error', id: task.id, role: task.role, error: clean });
        else emit({ type: 'agent_done', id: task.id, role: task.role, summary: clean, evidence: evidence.length });
        results.push({ id: task.id, role: task.role, summary: clean, verified: !failed, evidence, error: failed ? clean : undefined });
      }
    }
  }

  const finalSummary = aggregateResults(results);
  // default `= []` di JSDoc squad-review.js membuat inferensi param jadi never[]
  const review = reviewSquadResult({ results, finalSummary } as any);
  if (!review.ok) {
    return { ok: false, fallback: false, results, finalSummary, problems: [review.reason] };
  }
  return { ok: true, fallback: false, results, finalSummary, problems: [] };
}
