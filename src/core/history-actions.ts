// Written by K'
/** Pure builders for non-result history events. */

/** Entry history yang dibangun modul ini selalu punya `action`; sisanya longgar. */
export interface HistoryEvent {
  action: string;
  [k: string]: unknown;
}

export function historyError(action: string, error: string, fields: Record<string, unknown> = {}): HistoryEvent {
  return { action, ...fields, verified: false, error };
}
export function historyCondition(condition: string): HistoryEvent { return { action: 'user_condition', condition }; }
export function historyNote(text: string): HistoryEvent { return { action: 'note', text }; }
