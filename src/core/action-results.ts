// Written by K'
/** Pure action-result builders shared by the execution loop. */

/**
 * Entry history hasil builder ini. Bentuknya heterogen per action (web_search
 * pakai `query`, web_fetch pakai `url`, dst), jadi dinyatakan longgar —
 * tapi `action` selalu ada.
 */
export interface ActionResultEntry {
  action: string;
  [k: string]: unknown;
}

export function buildEditHistory(target: string, verified: boolean, error?: string): ActionResultEntry {
  return { action: 'edit', target, approved: true, verified: verified === true, error: verified === true ? undefined : error };
}

export function buildDestructiveHistory(action: string, target: string, dest?: string | null, verified = true, error?: string): ActionResultEntry {
  return { action, target, dest, approved: true, verified: verified === true, error: verified === true ? undefined : error };
}

export function buildWebHistory(action: string, target: string, summary: string, verified: boolean, error?: string): ActionResultEntry {
  return { action, ...(action === 'web_search' ? { query: target } : { url: target }), summary, verified: verified === true, error: verified === true ? undefined : error };
}

export function buildMcpHistory(tool: string, result: unknown, error?: string): ActionResultEntry {
  return { action: 'mcp_call', tool, result, verified: !error, ...(error ? { error } : {}) };
}

export function buildChatHistory(reply: string): ActionResultEntry { return { action: 'chat', reply }; }
export function buildRememberHistory(key: string, value: string): ActionResultEntry { return { action: 'remember', key, value, verified: true }; }
export function buildReadHistory(target: string, content: string, range: unknown): ActionResultEntry { return { action: 'read', target, content, range, verified: true }; }
export function buildListHistory(target: string, listing: string): ActionResultEntry { return { action: 'list_dir', target, listing, verified: true }; }
export function buildDelegateHistory(agent: string, task: string, fields: Record<string, unknown> = {}): ActionResultEntry { return { action: 'delegate', agent, task, ...fields }; }
