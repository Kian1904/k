// src/core/context-window.ts — context window (max token) per model (M96).
//
// Sumber: /models provider (OpenRouter: context_length; Groq: context_window
// / context_length; kalau provider ga punya field → fallback default).
// Hasil di-cache di memori + ~/.kian_data/context-window.json (TTL 24 jam)
// supaya bar context count ga perlu fetch tiap turn.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_CONTEXT_WINDOW = 32_000;
const TTL_MS = 24 * 60 * 60 * 1000;
const mem = new Map<string, number>();

function cacheFile(): string {
  return path.join(os.homedir(), '.kian_data', 'context-window.json');
}

function readCache(): Record<string, { n: number; at: number }> {
  try {
    const j = JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

function writeCache(cache: Record<string, { n: number; at: number }>): void {
  try {
    fs.mkdirSync(path.dirname(cacheFile()), { recursive: true });
    fs.writeFileSync(cacheFile(), JSON.stringify(cache), 'utf8');
  } catch { /* best-effort */ }
}

/** Ambil context window satu model dari /models provider. null = provider ga punya data. */
export async function fetchContextWindow(
  baseUrl: string,
  apiKey: string,
  modelId: string,
): Promise<number | null> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      data?: Array<{
        id?: string;
        context_window?: number;
        context_length?: number;
        max_context_length?: number;
        top_provider?: { context_length?: number };
      }>;
    };
    const entry = (j.data ?? []).find((m) => m.id === modelId);
    if (!entry) return null;
    const n = Number(
      entry.context_window ??
        entry.context_length ??
        entry.max_context_length ??
        entry.top_provider?.context_length ??
        0,
    );
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/**
 * Context window buat (provider, model). Cek memori → cache disk → fetch live.
 * Ga ketemu = DEFAULT_CONTEXT_WINDOW.
 */
export async function getContextWindow(providerName: string, modelId: string): Promise<number> {
  const key = `${providerName}::${modelId}`;
  const fromMem = mem.get(key);
  if (fromMem) return fromMem;

  const disk = readCache();
  const hit = disk[key];
  if (hit && Number.isFinite(hit.n) && hit.n > 0 && Date.now() - hit.at < TTL_MS) {
    mem.set(key, hit.n);
    return hit.n;
  }

  let n: number | null = null;
  try {
    const { loadProviders } = await import('../providers-registry.ts');
    const p = loadProviders().find((x) => x.name === providerName);
    if (p && p.baseUrl && p.apiKey) {
      n = await fetchContextWindow(p.baseUrl, p.apiKey, modelId);
    }
  } catch { /* registry ga siap */ }

  const value = n ?? DEFAULT_CONTEXT_WINDOW;
  mem.set(key, value);
  if (n !== null) {
    disk[key] = { n, at: Date.now() };
    writeCache(disk);
  }
  return value;
}

/** Reset cache memori (buat test). */
export function clearContextWindowCache(): void {
  mem.clear();
}
