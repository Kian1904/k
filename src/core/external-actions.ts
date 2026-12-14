// Written by K'
/** Pure request/record builders for external action adapters. */

export interface DelegateRequest {
  agent: string;
  task: string;
  options: { cwd: string; sandbox: boolean; outputFormat: string; timeoutMs: number };
}

export interface McpRequest {
  tool: string;
  args: unknown;
}

/** Satu hasil pencarian web (dipakai menyusun record history). */
export interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
}

/**
 * Entry history web_search. `PlanHistoryEntry` (plan.ts) adalah tipe history
 * otoritatif dan PUNYA index signature — supaya entry ini kompatibel, index
 * signature yang sama perlu ada di sini juga.
 */
export interface SearchRecord {
  action: 'web_search';
  query: string;
  provider: string;
  summary: string;
  verified: boolean;
  error?: string;
  [k: string]: unknown;
}

export interface FetchRecord {
  action: 'web_fetch';
  url: string;
  summary: string;
  verified: boolean;
  error?: string;
  [k: string]: unknown;
}

export function buildDelegateRequest(agent: string, task: string, cwd: string): DelegateRequest {
  return { agent, task, options: { cwd, sandbox: true, outputFormat: 'json', timeoutMs: 120_000 } };
}

export function buildMcpRequest(tool: string, args: unknown): McpRequest {
  return { tool, args };
}

export function buildSearchRecord(query: string, provider: string, results: SearchResultItem[] = []): SearchRecord {
  const summary = results.map((r, i) => `[${i + 1}] ${r.title}\n${r.url}\n${r.snippet}`).join('\n\n');
  return { action: 'web_search', query, provider, summary: summary || '(tidak ada hasil)', verified: results.length > 0, error: results.length > 0 ? undefined : 'search tidak menghasilkan sumber' };
}

export function buildFetchRecord(url: string, summary: string, verified: boolean, error?: string): FetchRecord {
  return { action: 'web_fetch', url, summary, verified: verified === true, error: verified === true ? undefined : error };
}

export function normalizeDelegateError(result: { error?: string } = {}): string {
  return result.error || 'gagal';
}
