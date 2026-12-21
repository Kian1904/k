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
import ktools from './ktools.js';
import instabox from './instabox.js';
import context7 from './context7.js';
import deepwiki from './deepwiki.js';
import gitmcp from './gitmcp.js';
import cloudflareDocs from './cloudflare-docs.js';
import msLearn from './ms-learn.js';
import huggingface from './huggingface.js';
import exa from './exa.js';
import edgeonePages from './edgeone-pages.js';
import neon from './neon.js';
import astroDocs from './astro-docs.js';
import vercel from './vercel.js';
import trends from './trends.js';
import firecrawl from './firecrawl.js';

/** @type {Array} */
export const CATALOG = [
  ktools,
  instabox, // M89 — Instabox MCP (Streamable HTTP; key dari env MCP_INSTABOX_API_KEY)
  context7, // M110 — Context7 docs library (no auth)
  deepwiki, // M110 — DeepWiki repo Q&A (no auth)
  gitmcp,   // M110 — GitMCP instant repo docs (no auth)
  cloudflareDocs, // M110 — Cloudflare Docs (no auth)
  msLearn,  // M110 — Microsoft Learn (no auth)
  huggingface, // M110 — Hugging Face Hub (no auth optional key)
  exa,      // M110 — Exa search (key opsional)
  edgeonePages, // M110 — EdgeOne Pages deploy (no auth)
  neon,     // M110 — Neon Postgres (butuh API key)
  astroDocs, // M110 — Astro Docs (no auth)
  vercel,   // M110 — Vercel deploy & logs (OAuth device flow)
  trends,   // M110 — Trends MCP market research (Bearer API key)
  firecrawl, // M110 — Firecrawl scrape/crawl/search (keyless + API key)
];

/**
 * Resolve URL + apiKey dari env, lalu buang entry yang URL-nya kosong.
 * Dipakai `/connect catalog` buat daftar connector yang BENERAN bisa dipakai
 * di environment ini (bukan nampilin entry yang env-nya belum diisi).
 *
 * @returns {{ id: string, name: string, url: string, apiKey: string|null, description: string }[]}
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
