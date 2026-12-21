/**
 * mcp/catalog/index.js — Known MCP connectors.
 * Tambah entry baru di sini kalau ada connector baru yang stabil dan sering dipakai.
 *
 * Setiap entry: { id, name, url, description, envUrlVar, envKeyVar? }
 *   - url: fallback default (boleh null kalau wajib dari env)
 *   - envUrlVar: nama env var yang menimpa url (biar gak hardcode di source)
 *   - envKeyVar: nama env var buat apiKey (opsional)
 *
 * @type {{ id: string, name: string, url: string|null, description: string, envUrlVar: string, envKeyVar?: string, requiresKey?: boolean }[]}
 */
import instabox from './instabox.js';
import context7 from './context7.js';
import deepwiki from './deepwiki.js';
import exa from './exa.js';
import vercel from './vercel.js';
import trends from './trends.js';
import firecrawl from './firecrawl.js';

/** @type {Array} */
export const CATALOG = [
  context7,  // Docs library (no auth)
  deepwiki,  // Repo Q&A (no auth)
  exa,       // Web search (no auth opsional key)
  firecrawl, // Scrape/crawl/search (keyless + API key)
  instabox,  // Sandbox machines (butuh MCP_INSTABOX_API_KEY)
  trends,    // Market research (Bearer TRENDS_API_KEY)
  vercel,    // Deploy & logs (OAuth device flow)
];

/**
 * Resolve URL + apiKey dari env, lalu buang entry yang URL-nya kosong.
 * Dipakai `/mcp catalog` buat daftar connector yang BENERAN bisa dipakai
 * di environment ini (bukan nampilin entry yang env-nya belum diisi).
 *
 * @returns {{ id: string, name: string, url: string, apiKey: string|null, description: string, authType?: string, requiresKey?: boolean, envKeyVar?: string }[]}
 */
export function resolveCatalog(env = process.env) {
  const out = [];
  for (const entry of CATALOG) {
    const url = (entry.envUrlVar && env[entry.envUrlVar]) || entry.url || '';
    if (!url) continue; // env belum diisi → skip, jangan tampilkan connector mati
    const apiKey = entry.envKeyVar ? (env[entry.envKeyVar] || null) : null;
    // M89: connector yang wajib API key (requiresKey) jangan ditawarkan kalau
    // key-nya belum ada — sama prinsipnya dengan URL kosong: jangan tawarin
    // connector yang pasti gagal.
    if (entry.requiresKey && !apiKey) continue;
    out.push({
      id: entry.id,
      name: entry.name,
      url,
      apiKey,
      description: entry.description,
      // M110 fix: field ini dulu DIBUANG di sini, jadi /mcp catalog gak bisa
      // bedain no-auth / key opsional / wajib key dan semuanya tampil "(key)".
      ...(entry.authType ? { authType: entry.authType } : {}),
      ...(entry.requiresKey ? { requiresKey: true } : {}),
      ...(entry.envKeyVar ? { envKeyVar: entry.envKeyVar } : {}),
    });
  }
  return out;
}

/**
 * Cari entry catalog berdasarkan id.
 * @param {string} id
 */
export function findInCatalog(id) {
  return CATALOG.find(c => c.id === id) || null;
}
