// M39: circuit breaker per provider, tanpa leak secret.

export interface ProviderHealthEntry {
  failures: number;
  lastStatus: number | null;
  cooldownUntil: number;
}

export interface ProviderFailureInfo {
  retryAfter?: number | string;
  status?: number;
}

export interface ProviderHealth {
  isAvailable(name: string): boolean;
  recordFailure(name: string, info?: ProviderFailureInfo): void;
  recordSuccess(name: string): void;
  snapshot(): Record<string, ProviderHealthEntry>;
}

export interface ProviderHealthOptions {
  cooldownMs?: number;
}

export function createProviderHealth({ cooldownMs = 60000 }: ProviderHealthOptions = {}): ProviderHealth {
  const state = new Map<string, ProviderHealthEntry>();

  function isAvailable(name: string): boolean {
    const s = state.get(name);
    if (!s) return true;
    if (s.cooldownUntil && Date.now() < s.cooldownUntil) return false;
    return true;
  }

  function recordFailure(name: string, info: ProviderFailureInfo = {}): void {
    const retryAfter = Number(info.retryAfter) || 0;
    const cooldown = Math.max(cooldownMs, retryAfter * 1000);
    state.set(name, {
      failures: (state.get(name)?.failures || 0) + 1,
      lastStatus: info.status || null,
      cooldownUntil: Date.now() + cooldown,
    });
  }

  function recordSuccess(name: string): void {
    state.delete(name);
  }

  function snapshot(): Record<string, ProviderHealthEntry> {
    const out: Record<string, ProviderHealthEntry> = {};
    for (const [k, v] of state.entries()) {
      out[k] = { failures: v.failures, lastStatus: v.lastStatus, cooldownUntil: v.cooldownUntil };
    }
    return out;
  }

  return { isAvailable, recordFailure, recordSuccess, snapshot };
}
