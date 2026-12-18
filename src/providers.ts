// src/providers.ts — Dynamic multi-provider cascade reading from settings.json

import { loadProviders, type ProviderConfig } from './providers-registry.ts';
import { createProviderHealth } from './provider-health.ts';
import { readRoutingConfig } from './config-store.ts';

// M39: circuit breaker per provider. 429/rate-limit = cooldown, jangan dipanggil
// berulang-ulang sampai semua provider ikut tenggelam.
export const providerHealth = createProviderHealth({ cooldownMs: 60000 });

// ── Tipe dasar cascade ───────────────────────────────────────────────────────

/** Callback streaming: dipanggil per potongan teks yang datang. */
export type TokenCallback = (token: string) => void;

/**
 * Fungsi ask satu provider. Selalu resolve string (boleh kosong);
 * throw kalau provider gagal — cascade yang putuskan fallback.
 */
export type ProviderAskFn = (
  systemPrompt: string,
  userPrompt: string,
  onToken?: TokenCallback
) => Promise<string>;

export interface DynamicProvider {
  key: string;
  name: string;
  fn: ProviderAskFn;
}

export interface ProviderNameEntry {
  key: string;
  label: string;
}

// ── Adapter: OpenAI-compatible provider ──────────────────────────────────────
// onToken: opsional. Kalau dikasih, teks di-stream ke caller sambil tetep
// dikumpulin utuh sebagai return value (jadi caller lama gak terpengaruh).
function makeOpenAICompatible({ name, baseUrl, apiKey, model }: Pick<ProviderConfig, 'name' | 'baseUrl' | 'apiKey' | 'model'>): ProviderAskFn {
  return async function ask(systemPrompt: string, userPrompt: string, onToken?: TokenCallback): Promise<string> {
    // Bangun URL lewat URL object, BUKAN concat string: baseUrl yang sudah punya
    // query string (mis. `...?mode=x`) bakal rusak kalau di-concat (query string
    // ke-append SETELAH /chat/completions). URL object nanganin path + query bener.
    const url = new URL(baseUrl);
    if (!url.pathname.endsWith('/chat/completions')) {
      url.pathname = url.pathname.replace(/\/$/, '') + '/chat/completions';
    }
    const completeUrl = url.toString();

    // No-auth provider (apiKey kosong): JANGAN kirim header Authorization sama
    // sekali — endpoint anonim (mis. OVHcloud) kadang nolak request yang bawa
    // Bearer kosong/salah. Backward compatible: provider ber-key tetap dikirim.
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = 'Bearer ' + apiKey;

    const useStream = typeof onToken === 'function';

    const res = await fetch(completeUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.2,
        // M56: matikan native tool-calling. Model baru (gpt-oss, qwen3, dll)
        // punya tool-calling bawaan yang MENIMPA instruksi format teks agent
        // (mereka balas <tool_call> atau JSON, bukan "ACTION: ..."). Ini bikin
        // parser gagal total. tool_choice:'none' memaksa mereka balas teks biasa.
        tool_choice: 'none',
        ...(useStream ? { stream: true } : {})
      })
    });

    if (!res.ok) throw new Error(`${name} API error ${res.status}: ${await res.text()}`);

    // ── Jalur non-streaming (default, dipakai semua test) ────────────────────
    if (!useStream) {
      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content;
      // Beberapa model (reasoning-first) balikin content kosong + naro hasil di
      // reasoning/reasoning_content. Kalau kosong, ambil itu biar gak dianggap
      // sukses kosong (jebakan empty-200 yang bikin cascade mandek). Fallback ini
      // CUMA jalan di non-streaming — waktu streaming gak ada reasoning_content.
      if (content == null || content === '') {
        const msg = data?.choices?.[0]?.message || {};
        const alt = msg.reasoning_content || msg.reasoning || '';
        if (alt) return alt;
      }
      return content;
    }

    // ── Jalur streaming (SSE) ────────────────────────────────────────────────
    // Provider yang gak ngerti `stream: true` balikin JSON biasa, bukan SSE.
    // Deteksi dari Content-Type: kalau bukan event-stream, balik ke json().
    const ctype = res.headers.get('content-type') || '';
    if (!ctype.includes('text/event-stream')) {
      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content;
      if (content) onToken(content);
      if (content == null || content === '') {
        const msg = data?.choices?.[0]?.message || {};
        const alt = msg.reasoning_content || msg.reasoning || '';
        if (alt) { onToken(alt); return alt; }
      }
      return content;
    }

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    let doneReasoningOnly = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // SSE: pisah per baris, tiap data-line diawali "data: ".
      const lines = buffer.split('\n');
      buffer = lines.pop() as string; // sisa baris yang belum lengkap, simpan buat iterasi berikutnya

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        let chunk;
        try { chunk = JSON.parse(payload); } catch { continue; }

        const delta = chunk?.choices?.[0]?.delta || {};
        const piece = delta.content;
        if (typeof piece === 'string' && piece) {
          full += piece;
          onToken(piece);
        } else if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
          // Model reasoning-first: kalau nanti `content` kosong semua, teks
          // reasoning ini yang dipakai (jaga perilaku fallback non-streaming).
          doneReasoningOnly = true;
        }
      }
    }

    if (full) return full;
    if (doneReasoningOnly) {
      // Server cuma ngirim reasoning, gak ada content sama sekali → anggap gagal
      // supaya cascade lanjut ke provider berikutnya (bukan return kosong).
      throw new Error(`${name}: stream cuma berisi reasoning tanpa content`);
    }
    return full;
  };
}

// ── Adapter: Gemini (beda endpoint shape) ────────────────────────────────────
// Gemini streaming pakai ?alt=sse; di sini sengaja non-streaming dulu biar
// sederhana — Gemini jarang jadi primary di cascade ini.
async function askGeminiDynamic(
  baseUrl: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  onToken?: TokenCallback
): Promise<string> {
  if (!apiKey) throw new Error('API key Gemini kosong di settings.json');

  const url = `${baseUrl}/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }]
    })
  });

  if (!res.ok) throw new Error(`Gemini API error ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const text = data.candidates[0].content.parts[0].text;
  if (typeof onToken === 'function' && text) onToken(text);
  return text;
}

// ── Runtime model switch state ───────────────────────────────────────────────
let _primaryKey: string | null = null;
export function setModelPrimary(key: string): void { _primaryKey = key; }
/**
 * M80j — primary provider aktif. Kalau runtime belum set (_primaryKey null),
 * ambil dari config (config.local.yaml → routing.primary). Sebelumnya null
 * kalau askWithFallback belum jalan → header ga nunjukin model id, picker ga
 * nandain "← dipakai".
 */
export function getModelPrimary(): string | null {
  if (_primaryKey) return _primaryKey;
  try {
    const cfg = readRoutingConfig();
    // primary harus konsisten dengan cascade[0]; kalau config primary ga ada
    // di cascade, cascade[0] yang dipakai (biar label provider = provider
    // yang beneran dipanggil duluan).
    if (cfg?.cascade?.length) {
      if (cfg.primary && cfg.cascade.includes(cfg.primary)) return cfg.primary;
      return cfg.cascade[0];
    }
    if (cfg?.primary) return cfg.primary;
  } catch {
    // config belum siap — fallback ke env legacy
  }
  return process.env.MODEL_PRIMARY ?? null;
}

export const fallbackState: { lastProvider: string | null } = { lastProvider: null };

// M80b — hook real-time: repl daftarin callback (setState model) di sini;
// providers manggil tiap kali provider AKTIF berubah (failover/fallback).
// Kosong = tidak ada yang dengarkan (test, CLI one-shot).
export const onActiveProviderChange: { fn: ((label: string) => void) | null } = { fn: null };

// ── Build active provider list from settings.json ────────────────────────────
export function getDynamicProviders(): DynamicProvider[] {
  const providersData = loadProviders();
  return providersData
    .filter(p => p.active)
    .map(p => {
      const isGemini = p.name === 'gemini'
        || p.baseUrl.includes('google')
        || p.baseUrl.includes('generativelanguage');

      return {
        key: p.name,
        name: p.name.toUpperCase(),
        fn: isGemini
          ? (sys: string, usr: string, onToken?: TokenCallback) => askGeminiDynamic(p.baseUrl, p.apiKey, p.model, sys, usr, onToken)
          : makeOpenAICompatible({ name: p.name, baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model })
      };
    });
}

// For /model menu
// PENTING: jangan evaluasi loadProviders() di top-level. ESM hoisting bisa
// menjalankan module ini SEBELUM `dotenv/config` selesai → process.env kosong →
// semua apiKey/model jadi kosong (bug: cascade mati total). Jadikan lazy.
export function getProviderNames(): ProviderNameEntry[] {
  return loadProviders().map(p => ({
    key: p.name,
    label: `${p.name.toUpperCase()} (${p.name})`
  }));
}

// Backward-compat: Proxy yang dievaluasi saat diakses, bukan saat import.
export const PROVIDER_NAMES: ProviderNameEntry[] = new Proxy<ProviderNameEntry[]>([] as ProviderNameEntry[], {
  get(_t, prop) {
    const list = getProviderNames();
    const v = (list as unknown as Record<string | symbol, unknown>)[prop];
    return typeof v === 'function' ? v.bind(list) : v;
  },
  has(_t, prop) { return prop in getProviderNames(); },
  ownKeys() { return Reflect.ownKeys(getProviderNames()); },
  getOwnPropertyDescriptor(_t, prop) {
    return Object.getOwnPropertyDescriptor(getProviderNames(), prop);
  },
});

// ── Cascade race ─────────────────────────────────────────────────────────────
// onToken diteruskan ke provider. PENTING: kalau provider gagal di TENGAH
// streaming, sebagian teks mungkin sudah terlanjur ter-print. Supaya gak
// nyampur output provider gagal + provider berikutnya, token yang sudah
// keluar dihitung (emitted) dan cascade berhenti nge-stream ke terminal
// begitu ada provider yang sukses (dia yang menang).
export async function raceProviders(
  providerList: DynamicProvider[],
  systemPrompt: string,
  userPrompt: string,
  onToken?: TokenCallback
): Promise<string> {
  const errors: string[] = [];
  // M80e: fail-open — kalau SEMUA cooldown, provider pertama tetap dicoba.
  // Rate limit itu tebakan; lebih baik kena 429 sekali lagi daripada chat
  // mati total cuma karena circuit breaker terlalu agresif.
  const cooldownSkipped: DynamicProvider[] = [];
  const usable: DynamicProvider[] = [];
  for (const p of providerList) {
    if (!providerHealth.isAvailable(p.key)) cooldownSkipped.push(p);
    else usable.push(p);
  }
  if (usable.length === 0 && cooldownSkipped.length > 0) {
    console.log(`[CIRCUIT] Semua provider cooldown — tetap coba ${cooldownSkipped[0].name} (fail-open).`);
    usable.push(cooldownSkipped[0]);
  }
  for (const p of usable) {
    try {
      const result = await p.fn(systemPrompt, userPrompt, onToken);
      providerHealth.recordSuccess(p.key);
      const changed = fallbackState.lastProvider !== p.name;
      fallbackState.lastProvider = p.name;
      // M80b: bar status real-time — provider yang BENAR-BENAR menjawab.
      if (changed && onActiveProviderChange.fn) {
        try { onActiveProviderChange.fn(p.name); } catch { /* UI opsional */ }
      }
      return result;
    } catch (err) {
      const e = err as Error;
      errors.push(`${p.name}: ${e.message.slice(0, 150)}`);
      if (/429|rate limit|too many requests|retry-after/i.test(e.message)) {
        const retryAfterMatch = e.message.match(/retry-after[^\d]*(\d+)/i);
        providerHealth.recordFailure(p.key, {
          status: 429,
          retryAfter: retryAfterMatch ? Number(retryAfterMatch[1]) : 0,
        });
        console.log(`[CIRCUIT] ${p.name} rate-limited (429) — cooldown 60 detik.`);
      }
      console.log(`[FALLBACK] ${p.name} gagal (${e.message.slice(0, 200)}) — coba provider berikutnya...`);
    }
  }
  const hadProvider = fallbackState.lastProvider !== null;
  fallbackState.lastProvider = null;
  // M80b: semua gagal → bar balik ke label primary biar ga ngeklaim yang salah.
  if (hadProvider && onActiveProviderChange.fn) {
    try { onActiveProviderChange.fn(''); } catch { /* UI opsional */ }
  }
  throw new Error(`Semua provider gagal:\n${errors.join('\n')}`);
}

// ── Main entry with /model override ─────────────────────────────────────────
// askWithFallback(sys, usr)            → string (perilaku lama, dipakai test)
// askWithFallback(sys, usr, { onToken }) → string + streaming ke callback
export async function askWithFallback(
  systemPrompt: string,
  userPrompt: string,
  opts?: { onToken?: TokenCallback }
): Promise<string> {
  const onToken = opts && typeof opts.onToken === 'function' ? opts.onToken : undefined;
  let order = getDynamicProviders();

  if (order.length === 0) {
    throw new Error('Tidak ada provider aktif di settings.json. Gunakan /auth untuk menambahkan.');
  }

  // M70 — routing dari config.yaml (prioritas: config.yaml > .env MODEL_PRIMARY > /model runtime).
  // config.yaml: { routing: { primary, cascade: [...] } } — provider yang tidak dikenal di-skip + warning.
  const cfg = readRoutingConfig();
  if (cfg?.cascade && cfg.cascade.length > 0) {
    const known = new Map(order.map(p => [p.key, p]));
    const ordered: DynamicProvider[] = [];
    for (const key of cfg.cascade) {
      const p = known.get(key);
      if (p) {
        ordered.push(p);
        known.delete(key);
      } else {
        console.warn(`[config.yaml] provider "${key}" di cascade tidak dikenal / tidak punya API key — skip.`);
      }
    }
    // sisanya (aktif tapi tidak disebut di cascade) ditempel di belakang
    for (const p of known.values()) ordered.push(p);
    if (ordered.length > 0) order = ordered;
  }
  if (!cfg?.cascade && !cfg?.primary && process.env.MODEL_PRIMARY) {
    setModelPrimary(process.env.MODEL_PRIMARY); // .env legacy path — sekali set, runtime override
  }
  if (cfg?.primary && !_primaryKey) {
    setModelPrimary(cfg.primary);
  }

  if (_primaryKey) {
    const idx = order.findIndex(p => p.key === _primaryKey);
    if (idx > 0) {
      const [chosen] = order.splice(idx, 1);
      order = [chosen, ...order];
    }
  }

  return raceProviders(order, systemPrompt, userPrompt, onToken);
}
