// Written by K'
import { buildTaskContract, type TaskContract } from '../task-contract.ts';
import { TASK_STATUS, createJournal, appendEntry, type JournalHandle, type JournalEntry } from '../task-journal.ts';
import { setWorkspaceRoot } from './workspace.js';
import type { AgentConfig } from './task-config.ts';
import type { PlanHistoryEntry } from '../plan.ts';

/**
 * Satu langkah history dalam task.
 *
 * Bentuknya memakai `PlanHistoryEntry` dari plan.ts — itu tipe history
 * OTORITATIF di repo ini (punya index signature + semua field polimorfik:
 * result, condition, summary, dst). Jangan definisikan ulang di sini: dulu
 * modul ini punya interface sendiri, dan hasilnya history tidak kompatibel
 * dengan plan/evidence/review yang memakainya.
 */
export type TaskHistoryItem = PlanHistoryEntry;

export interface CreateTaskContextInput {
  instruction?: string;
  agentConfig?: AgentConfig | null;
  threadId?: string | number | null;
  journalEnabled?: boolean;
  journalDir?: string;
  cwd?: string;
  taskId?: string;
  workspaceRoot?: string;
}

export interface TaskContext {
  history: TaskHistoryItem[];
  contract: TaskContract;
  journal: JournalHandle | null;
  journalLog: (entry: Partial<JournalEntry>) => JournalEntry | null;
  pushHistory: (item: TaskHistoryItem) => TaskHistoryItem;
}

/**
 * Create the state shared by one single-agent task.
 * This boundary owns history, contract, and optional journal persistence.
 */
export function createTaskContext({
  instruction = '',
  agentConfig = null,
  threadId = null,
  journalEnabled = true,
  journalDir,
  cwd = process.cwd(),
  // M112: `kian run --headless` menetapkan taskId + folder journal lewat env
  // supaya runner bisa membaca balik status terminal task yang baru dijalankan.
  // Tanpa ini, journal ditulis ke nama acak dan exit code tidak bisa diverifikasi.
  taskId = process.env.KIAN_TASK_ID || `t-${Date.now()}-${process.pid}`,
  workspaceRoot,
}: CreateTaskContextInput = {}): TaskContext {
  const resolvedJournalDir = journalDir || process.env.KIAN_JOURNAL_DIR || undefined;
  if (workspaceRoot) setWorkspaceRoot(workspaceRoot);
  const history: TaskHistoryItem[] = [];
  const contract: TaskContract = agentConfig && agentConfig.contractEnabled === false
    ? { goal: '', constraints: [], acceptance: [], risk: 'low', instruction: '' }
    : buildTaskContract(instruction);

  let journal: JournalHandle | null = null;
  if (journalEnabled) {
    try {
      journal = createJournal({
        ...(resolvedJournalDir ? { dir: resolvedJournalDir } : {}),
        taskId,
        goal: instruction,
        status: TASK_STATUS.RUNNING,
        meta: {
          agent: agentConfig?.name || 'generic',
          cwd,
          threadId: threadId ?? null,
          risk: contract.risk,
          // M110: sumber task — 'repl' (interaktif, layak auto-resume) atau
          // 'programmatic' (test/telegram/web). Tanpa ini, journal dari test
          // suite bikin prompt auto-resume spam.
          source: process.env.KIAN_TASK_SOURCE || 'programmatic',
        },
      });
    } catch {
      journal = null;
    }
  }

  const journalLog = (entry: Partial<JournalEntry>): JournalEntry | null => {
    if (!journal) return null;
    try { return appendEntry(journal, entry); } catch { return null; }
  };

  const pushHistory = (item: TaskHistoryItem): TaskHistoryItem => {
    history.push(item);
    if (item && typeof item === 'object') {
      journalLog({
        type: 'action',
        action: item.action,
        target: item.target,
        command: item.command,
        verified: item.verified === true,
        // History polimorfik: `item.error` bisa bukan string (mis. objek dari
        // builder lain). JournalEntry.error bertipe string, tapi runtime JS
        // lama mengirim apa adanya — cast ini menjaga perilaku itu.
        error: item.error as string | undefined,
        approved: item.approved,
      });
    }
    return item;
  };

  return { history, contract, journal, journalLog, pushHistory };
}
