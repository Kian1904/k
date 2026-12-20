// src/core/model-catalog.ts — Katalog model per provider (M80i).
//
// /model harus bisa NAMPILIN SEMUA model yang user punya (bukan cuma daftar
// provider), lalu user pilih model itu dengan keyboard/extended-keys, lalu
// kembali ke layar utama.
//
// Sumber katalog:
//   1. Model yang dikonfigurasi user (config.local.yaml → models.<provider>)
//   2. Model live dari API provider (OpenRouter /models, NVIDIA /v1/models)
//   3. Fallback: model yang sedang dipakai provider
//
// Written by K'

import { readRoutingConfig } from '../config-store.ts';
import {
  isBlacklisted,
  readBlacklistConfig,
} from './model-blacklist.ts';

export interface ModelEntry {
  id: string;
  provider: string;
  /** Model default provider (selalu ada, walau gak di katalog live). */
  isDefault?: boolean;
  /** Free tier (OpenRouter pricing 0). */
  free?: boolean;
  contextLength?: number;
}

export interface ProviderCatalog {
  provider: string;
  baseUrl: string;
  hasKey: boolean;
  models: ModelEntry[];
  /** Error kalau live fetch gagal (katalog tetap pakai yang lokal). */
  liveError?: string;
}

/** Model yang dikonfigurasi user per provider. */
export function configuredModels(): Record<string, string> {
  try {
    const models = readRoutingConfig()?.models;
    return models && typeof models === 'object' ? { ...models } : {};
  } catch {
    return {};
  }
}

/** Ambil daftar model live dari provider (best-effort,timeout pendek). */
async function fetchLiveModels(
  provider: string,
  baseUrl: string,
  apiKey: string,
): Promise<{ models: ModelEntry[]; error?: string }> {
  const isOpenRouter = /openrouter\.ai/.test(baseUrl);
  const isNvidia = /nvidia\.com/.test(baseUrl);
  const isGroq = /groq\.com/.test(baseUrl);
  const isMistral = /mistral\.ai/.test(baseUrl);

  try {
    if (isOpenRouter) {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return { models: [], error: `HTTP ${res.status}` };
      const j = (await res.json()) as {
        data?: Array<{ id: string; context_length?: number; pricing?: { prompt?: string; completion?: string } }>;
      };
      const models = (j.data ?? [])
        .filter((m) => {
          const p = m.pricing ?? {};
          return Number(p.prompt ?? 1) === 0 && Number(p.completion ?? 1) === 0;
        })
        .map((m) => ({
          id: m.id,
          provider,
          free: true,
          contextLength: m.context_length,
        }));
      return { models };
    }

    if (isNvidia) {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return { models: [], error: `HTTP ${res.status}` };
      const j = (await res.json()) as { data?: Array<{ id: string; context_window?: number; context_length?: number }> };
      return {
        models: (j.data ?? []).map((m) => ({
          id: m.id,
          provider,
          contextLength: m.context_window ?? m.context_length,
        })),
      };
    }

    if (isGroq) {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return { models: [], error: `HTTP ${res.status}` };
      const j = (await res.json()) as { data?: Array<{ id: string; context_window?: number; context_length?: number }> };
      return {
        models: (j.data ?? []).map((m) => ({
          id: m.id,
          provider,
          contextLength: m.context_window ?? m.context_length,
        })),
      };
    }

    if (isMistral) {
      const res = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return { models: [], error: `HTTP ${res.status}` };
      const j = (await res.json()) as { data?: Array<{ id: string }> };
      return { models: (j.data ?? []).map((m) => ({ id: m.id, provider })) };
    }

    return { models: [] };
  } catch (e) {
    return { models: [], error: e instanceof Error ? e.message.slice(0, 80) : String(e) };
  }
}

/**
 * Katalog lengkap: semua model yang user punya per provider.
 * Model terlarang (blacklist) TIDAK ikut — user ga mau lihat itu.
 */
export async function buildCatalog(
  providers: Array<{ name: string; baseUrl: string; apiKey: string; model: string; active: boolean }>,
): Promise<ProviderCatalog[]> {
  const { patterns } = readBlacklistConfig();
  const cfgModels = configuredModels();
  const out: ProviderCatalog[] = [];

  for (const p of providers) {
    if (!p.active) continue;
    const seen = new Set<string>();
    const models: ModelEntry[] = [];

    // 1. Model live (kalau bisa diambil)
    if (p.apiKey && p.baseUrl) {
      const live = await fetchLiveModels(p.name, p.baseUrl, p.apiKey);
      for (const m of live.models) {
        if (seen.has(m.id) || isBlacklisted(m.id, patterns)) continue;
        seen.add(m.id);
        models.push(m);
      }
      if (live.error) out.push({ provider: p.name, baseUrl: p.baseUrl, hasKey: true, models: [], liveError: live.error });
    }

    // 2. Model yang dikonfigurasi user (pasti tampil walau live gagal)
    const configured = cfgModels[p.name];
    if (configured && !seen.has(configured) && !isBlacklisted(configured, patterns)) {
      seen.add(configured);
      models.unshift({ id: configured, provider: p.name, isDefault: true });
    }

    // 3. Model aktif sekarang (fallback terakhir)
    if (p.model && !seen.has(p.model) && !isBlacklisted(p.model, patterns)) {
      seen.add(p.model);
      models.push({ id: p.model, provider: p.name, isDefault: true });
    }

    if (models.length) {
      out.push({
        provider: p.name,
        baseUrl: p.baseUrl,
        hasKey: Boolean(p.apiKey),
        models,
        liveError: out.find((o) => o.provider === p.name)?.liveError,
      });
    }
  }
  return out;
}
