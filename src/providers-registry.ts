// src/providers-registry.ts — Provider JSON registry with chmod 600 permission
// Storage: .settings.json

import fs from 'fs';
import path from 'path';
import os from 'os';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { readRoutingConfig } from './config-store.ts';
import { isBlacklisted, readBlacklistConfig } from './core/model-blacklist.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = path.join(__dirname, '..'); // root repo (src/../ = root)
// KIAN_SETTINGS: override path buat test isolasi — tanpa ini test ikut makan
// .settings.json user asli (dan provider mock sisa run sebelumnya).
const SETTINGS_PATH = process.env.KIAN_SETTINGS
  ? path.resolve(process.env.KIAN_SETTINGS)
  : path.join(CONFIG_DIR, '.settings.json');

export interface ProviderConfig {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  active: boolean;
}

// 3 Default Providers bawaan (seed) — hanya yang terverifikasi jalan (2026-11-14).
// Dibuang: xkiro-coder (model 404), gemini (key kosong), openrouter (401),
// mistral (429 rate limit). Lihat SPEC M57.
// M80 — provider yang DIBUANG permanen (permintaan user: "delete model
// xkiro dari bar atas sama bar bawah"). Meski key-nya masih ada di .env,
// provider ini ga akan muncul di registry/menu.
const EXCLUDED_PROVIDERS = new Set(['xkiro', 'xkiro-coder']);

// M80f — baseUrl default untuk provider yang dikenal dari .env.
// Tanpa ini, provider .env extra terdaftar dengan baseUrl kosong → fetch ke
// '' → "Invalid URL" → cascade gagal semua.
const DEFAULT_BASE_URLS: Record<string, string> = {
  openrouter: 'https://openrouter.ai/api/v1',
  mistral: 'https://api.mistral.ai/v1',
  groq: 'https://api.groq.com/openai/v1',
  nvidia: 'https://integrate.api.nvidia.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  together: 'https://api.together.xyz/v1',
  fireworks: 'https://api.fireworks.ai/inference/v1',
  cerebras: 'https://api.cerebras.ai/v1',
};

const DEFAULT_PROVIDERS: ProviderConfig[] = [
  // M80: xkiro DIBUANG dari seed (permintaan user: "delete model xkiro").
  // Kalau suatu saat butuh lagi, tambahkan XKIRO_API_KEY + entri di sini.
  {
    name: "nvidia",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    apiKey: process.env.NVIDIA_API_KEY || "",
    model: process.env.NVIDIA_MODEL || "poolside/laguna-xs-2.1",
    active: true
  },
  {
    name: "groq",
    baseUrl: "https://api.groq.com/openai/v1",
    apiKey: process.env.GROQ_API_KEY || "",
    model: process.env.GROQ_MODEL || "qwen/qwen3.8-27b",
    active: true
  }
];

/**
 * Memuat list provider dari file.
 * Melakukan auto-seed jika file belum ada.
 */
export function loadProviders(): ProviderConfig[] {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }

  if (!fs.existsSync(SETTINGS_PATH)) {
    const seeded = DEFAULT_PROVIDERS.map(p => ({ ...p }));
    applyEnvOverrides(seeded);
    applyConfigModelOverrides(seeded);
    const seeded2 = ensureEnvProviders(seeded);
    // M102: provider yang ditambah dari .env (mis. kenari) juga kena override
    // models.<name> di config.local.yaml — sebelumnya cuma dapat env *_MODEL.
    applyConfigModelOverrides(seeded2);
    applyModelBlacklist(seeded2);
    return seeded2;
  }

  try {
    const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_PROVIDERS;

    // ENV takes priority over settings.json. For each provider,
    // if the corresponding env var exists (and is truthy), it overrides
    // whatever is stored in settings.json. This makes .env the source of
    // truth for API keys.
    applyEnvOverrides(parsed as ProviderConfig[]);
    applyConfigModelOverrides(parsed as ProviderConfig[]);
    const parsed2 = ensureEnvProviders(parsed as ProviderConfig[]);
    // M102: provider dari .env (mis. kenari) ikut dapat models.<name> dari config.
    applyConfigModelOverrides(parsed2);
    applyModelBlacklist(parsed2);
    return parsed2;
  } catch {
    const seeded = DEFAULT_PROVIDERS.map(p => ({ ...p }));
    applyEnvOverrides(seeded);
    applyConfigModelOverrides(seeded);
    const seeded2 = ensureEnvProviders(seeded);
    // M102: provider yang ditambah dari .env (mis. kenari) juga kena override
    // models.<name> di config.local.yaml — sebelumnya cuma dapat env *_MODEL.
    applyConfigModelOverrides(seeded2);
    applyModelBlacklist(seeded2);
    return seeded2;
  }
}

/**
 * M80 — .env adalah sumber kebenaran untuk API keys, JUGA untuk daftar
 * provider: provider yang ada `*_API_KEY` di .env tapi belum terdaftar
 * (mis. openrouter, mistral) ikut masuk registry — bukan di-skip.
 */
function ensureEnvProviders(providers: ProviderConfig[]): ProviderConfig[] {
  const known = new Set(providers.map(p => p.name));
  const extras: ProviderConfig[] = [];
  for (const [key, val] of Object.entries(process.env)) {
    if (!key.endsWith('_API_KEY') || !val) continue;
    if (key.startsWith('MCP_')) continue;          // bukan LLM provider
    if (key === 'TAVILY_API_KEY' || key === 'SERPER_API_KEY') continue; // search tools
    const name = key.slice(0, -'_API_KEY'.length).toLowerCase().replace(/_/g, '-');
    if (EXCLUDED_PROVIDERS.has(name)) continue;    // M80: dibuang permanen
    if (known.has(name)) continue;
    const baseUrl = DEFAULT_BASE_URLS[name] ?? process.env[key.replace('_API_KEY', '_BASE_URL')] ?? '';
    if (!baseUrl) continue; // ga dikenal & ga ada override → JANGAN daftarkan
    extras.push({
      name,
      baseUrl,
      apiKey: val,
      model: process.env[key.replace('_API_KEY', '_MODEL')] || '',
      active: true,
    });
  }
  return [...providers, ...extras];
}

function applyEnvOverrides(providers: ProviderConfig[]): void {
  const toEnvName = (providerName: string): string =>
    providerName.toUpperCase().replace(/-/g, '_') + '_API_KEY';

  const toModelEnvName = (providerName: string): string =>
    providerName.toUpperCase().replace(/-/g, '_') + '_MODEL';

  const envNameOverride: Record<string, string> = { 'xkiro-coder': 'XKIRO_API_KEY' };
  const modelEnvOverride: Record<string, string> = { 'xkiro-coder': 'XKIRO_CODER_MODEL' };

  const getEnvKey = (providerName: string): string | undefined => {
    const envName = envNameOverride[providerName] || toEnvName(providerName);
    return process.env[envName];
  };

  const getEnvModel = (providerName: string): string | undefined => {
    const envName = modelEnvOverride[providerName] || toModelEnvName(providerName);
    return process.env[envName];
  };

  for (const p of providers) {
    const envVal = getEnvKey(p.name);
    if (envVal) {
      p.apiKey = envVal;
    }
    const envModel = getEnvModel(p.name);
    if (envModel) {
      p.model = envModel;
    }
  }
}

function applyConfigModelOverrides(providers: ProviderConfig[]): void {
  try {
    const models = readRoutingConfig()?.models;
    if (models) {
      for (const p of providers) {
        const model = models[p.name];
        if (typeof model === 'string' && model.trim()) p.model = model;
      }
    }
  } catch {
    // config optional; .env/default model remains usable
  }

}

/**
 * M80g — blacklist model. Model yang diblokir PERMANEN. Kalau provider punya
 * model pengganti di `blacklist.fallback`, pakai itu; kalau tidak, provider
 * dimatikan. WAJIB jalan TERAKHIR (setelah semua override model berlaku).
 */
function applyModelBlacklist(providers: ProviderConfig[]): void {
  const { patterns, fallback } = readBlacklistConfig();
  for (const p of providers) {
    if (!isBlacklisted(p.model, patterns)) continue;
    const repl = fallback[p.name];
    if (repl && !isBlacklisted(repl, patterns)) {
      console.log(`[BLACKLIST] Model "${p.model}" diblokir — provider ${p.name} pakai "${repl}".`);
      p.model = repl;
    } else {
      console.log(`[BLACKLIST] Model "${p.model}" diblokir — provider ${p.name} dimatikan.`);
      p.active = false;
    }
  }
}

/**
 * Menulis list provider dengan atomic write dan aman (chmod 600).
 */
export function saveProviders(list: ProviderConfig[]): void {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }

  const jsonStr = JSON.stringify(list, null, 2);

  // Validasi agar tidak corrupt (bisa di-parse balik)
  try {
    JSON.parse(jsonStr);
  } catch (err) {
    throw new Error(`Data provider tidak valid untuk stringify: ${err instanceof Error ? err.message : err}`);
  }

  // Atomic write menggunakan temporary file
  const tmpPath = `${SETTINGS_PATH}.tmp`;
  fs.writeFileSync(tmpPath, jsonStr, 'utf8');
  fs.renameSync(tmpPath, SETTINGS_PATH);

  // Set file permission chmod 600 agar hanya owner yang bisa baca/tulis
  try {
    fs.chmodSync(SETTINGS_PATH, 0o600);
  } catch {
    // Fallback shell command jika platform butuh chmod CLI
    try {
      execSync(`chmod 600 "${SETTINGS_PATH}"`);
    } catch {
      console.warn('[WARN] Gagal set chmod 600 pada settings.json');
    }
  }
}

export interface AddProviderInput {
  name: string;
  baseUrl: string;
  apiKey: string;
  model?: string;
  active?: boolean;
}

/**
 * Tambah provider baru.
 * Auto-append /chat/completions di URL jika bukan Gemini atau jika tidak diakhiri /v1.
 */
export function addProvider({ name, baseUrl, apiKey, model, active = true }: AddProviderInput): ProviderConfig {
  const list = loadProviders();
  const existingIdx = list.findIndex(p => p.name === name);

  // Normalisasi baseUrl polos jika dibutuhkan
  let cleanUrl = baseUrl.trim();
  if (cleanUrl.endsWith('/')) {
    cleanUrl = cleanUrl.slice(0, -1);
  }

  const newProvider: ProviderConfig = {
    name: name.trim().toLowerCase(),
    baseUrl: cleanUrl,
    apiKey: apiKey.trim(),
    model: (model || "qwen/qwen3-coder-plus:free").trim(),
    active
  };

  if (existingIdx >= 0) {
    list[existingIdx] = newProvider;
  } else {
    list.push(newProvider);
  }

  saveProviders(list);
  return newProvider;
}

/**
 * Hapus provider berdasarkan nama.
 */
export function removeProvider(name: string): ProviderConfig[] {
  const list = loadProviders();
  const filtered = list.filter(p => p.name !== name.trim().toLowerCase());
  saveProviders(filtered);
  return filtered;
}

/**
 * Jadikan provider sebagai prioritas pertama (primary) di cascade list.
 */
export function setPrimary(name: string): ProviderConfig[] {
  const list = loadProviders();
  const idx = list.findIndex(p => p.name === name.trim().toLowerCase());
  if (idx < 0) throw new Error(`Provider "${name}" tidak ditemukan.`);

  const [chosen] = list.splice(idx, 1);
  const updatedList = [chosen, ...list];
  saveProviders(updatedList);
  return updatedList;
}

/**
 * Update API Key provider yang sudah ada tanpa mengubah parameter lain.
 */
export function updateApiKey(name: string, newKey: string): ProviderConfig {
  const list = loadProviders();
  const provider = list.find(p => p.name === name.trim().toLowerCase());
  if (!provider) throw new Error(`Provider "${name}" tidak ditemukan.`);

  provider.apiKey = newKey.trim();
  saveProviders(list);
  return provider;
}
