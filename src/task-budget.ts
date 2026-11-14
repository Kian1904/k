// M40: budget per task, fail-closed kalau habis.

export type BudgetKey = 'steps' | 'searches' | 'fetches' | 'providerCalls';

/** Nama kind yang diterima consume(), termasuk bentuk singular alias-nya. */
export type BudgetConsumeKind = BudgetKey | 'step' | 'search' | 'fetch' | 'providerCall';

export interface BudgetSnapshot {
  used: Record<BudgetKey, number>;
  limits: Record<BudgetKey, number>;
  remaining: Record<BudgetKey, number>;
}

export interface TaskBudget {
  consume(kind: BudgetConsumeKind | string): boolean;
  snapshot(): BudgetSnapshot;
}

export interface TaskBudgetOptions {
  maxSteps?: number;
  maxSearches?: number;
  maxFetches?: number;
  maxProviderCalls?: number;
}

export function createTaskBudget({
  maxSteps = 25,
  maxSearches = 2,
  maxFetches = 3,
  maxProviderCalls = 8,
}: TaskBudgetOptions = {}): TaskBudget {
  const used: Record<BudgetKey, number> = { steps: 0, searches: 0, fetches: 0, providerCalls: 0 };
  const limits: Record<BudgetKey, number> = { steps: maxSteps, searches: maxSearches, fetches: maxFetches, providerCalls: maxProviderCalls };

  // Kind singular → key jamak. Key yang gak dikenal ditolak (fail-closed).
  const ALIAS: Record<string, BudgetKey> = { step: 'steps', search: 'searches', fetch: 'fetches', providerCall: 'providerCalls' };

  function consume(kind: BudgetConsumeKind | string): boolean {
    const key = ALIAS[kind] || kind;
    if (!(key in used)) return false;
    used[key]++;
    if (used[key] > limits[key]) { used[key]--; return false; }
    return true;
  }

  function snapshot(): BudgetSnapshot {
    return {
      used: { ...used },
      limits: { ...limits },
      remaining: {
        steps: limits.steps - used.steps,
        searches: limits.searches - used.searches,
        fetches: limits.fetches - used.fetches,
        providerCalls: limits.providerCalls - used.providerCalls,
      }
    };
  }

  return { consume, snapshot };
}
