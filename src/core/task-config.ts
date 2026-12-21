// Written by K'
import { composeAgentPrompt, filterToolsForAgent } from '../agents.js';
import { createTaskBudget, type TaskBudget } from '../task-budget.ts';
import { renderContract, type TaskContract } from '../task-contract.ts';

// M110: batas loop DIHAPUS — agent kerja sampai selesai. Compact context
// (compactHistory + shrinkHistory) yang jaga biar ga kebablasan.
// MAX_LOOPS env / agent.maxLoops tetap dihormati kalau diset eksplisit.
const DEFAULT_MAX_LOOPS = Number.POSITIVE_INFINITY;

/**
 * Bentuk AgentConfig. `agents.js` masih JS (registry agent = config, bukan
 * class), jadi interface ini menyatakan field yang benar-benar dibaca di sini.
 * Field lain (prompt, environment, dll) sengaja tidak dinyatakan karena tidak
 * dipakai modul ini.
 */
export interface AgentConfig {
  name: string;
  /** Aksi yang diizinkan untuk agent ini; null = semua aksi. */
  actions: string[] | null;
  /** [] = tanpa MCP, null = semua tool, ['a'] = whitelist. */
  mcpTools: string[] | null;
  maxLoops?: number;
  /** Kalau false, agent ini tidak pakai contract gate. */
  contractEnabled?: boolean;
  [k: string]: unknown;
}

export interface TaskRuntimeConfigInput {
  agentConfig?: AgentConfig | null;
  agentMd?: string | null;
  availableTools?: unknown[];
  contract?: TaskContract;
  env?: Record<string, string | undefined>;
}

export interface TaskRuntimeConfig {
  maxLoops: number;
  toolsForAgent: unknown[];
  allowedActions: string[] | null;
  systemPromptOverride: string | null;
  budget: TaskBudget;
}

/**
 * Build immutable-ish runtime configuration for one task.
 * No model calls, filesystem writes, or UI side effects happen here.
 */
export function createTaskRuntimeConfig({
  agentConfig = null,
  agentMd = null,
  availableTools = [],
  contract = { goal: '', constraints: [], acceptance: [], risk: 'low', instruction: '' },
  env = process.env,
}: TaskRuntimeConfigInput = {}): TaskRuntimeConfig {
  const envLoops = Number.parseInt(String(env.MAX_LOOPS ?? ''), 10);
  const agentLoops = agentConfig && typeof agentConfig.maxLoops === 'number' && agentConfig.maxLoops > 0
    ? agentConfig.maxLoops
    : NaN;
  const maxLoops = Number.isFinite(agentLoops)
    ? agentLoops
    : (Number.isFinite(envLoops) && envLoops > 0 ? envLoops : DEFAULT_MAX_LOOPS);
  // `agents.js` masih JS → cast di titik panggil, bukan menyebar `any`.
  const toolsForAgent = agentConfig
    ? (filterToolsForAgent as (tools: unknown[], allow: string[] | null) => unknown[])(availableTools, agentConfig.mcpTools)
    : availableTools;
  const allowedActions = agentConfig ? agentConfig.actions : null;
  let systemPromptOverride = agentConfig
    ? (composeAgentPrompt as (cfg: AgentConfig, md: string | null) => string)(agentConfig, agentMd)
    : null;

  if (contract.acceptance.length > 0) {
    const contractBlock = `\n\n## KONTRAK TASK (WAJIB DIPENUHI)\n${renderContract(contract)}\n\nACTION: done HANYA diterima kalau semua acceptance criteria di atas punya bukti aktual.\nKalau ada kriteria yang belum bisa dibuktikan, jangan pilih done — lakukan aksi yang membuktikannya.`;
    systemPromptOverride = `${systemPromptOverride || ''}${contractBlock}`;
  }

  const budget = createTaskBudget({
    maxSteps: maxLoops,
    maxSearches: Number.parseInt(env.MAX_SEARCH as string, 10) || 2,
    maxFetches: Number.parseInt(env.MAX_FETCH as string, 10) || 3,
    maxProviderCalls: env.MAX_LOOPS ? Math.min(maxLoops * 3, 30) : 15,
  });

  return { maxLoops, toolsForAgent, allowedActions, systemPromptOverride, budget };
}
