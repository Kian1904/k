// Written by K'
// Core execution boundary for web_search / web_fetch actions.
import { searchWeb } from '../../search.js';
import { fetchWebPage } from '../../web-fetch.js';

/**
 * Hasil web search. Bentuk ini sudah diasumsikan pemanggil (run-task.ts
 * mendestruktur `{ provider, results }`), jadi dinyatakan di sini agar tidak
 * perlu cast di pemanggil dan tipenya jadi satu sumber.
 */
export interface SearchHit {
  url: string;
  title: string;
  snippet: string;
}

export interface SearchResult {
  provider: string;
  results: SearchHit[];
}

/**
 * Hasil fetch halaman.
 *
 * Bentuknya SUDAH menjadi kontrak web-fetch.js:
 *   - sukses  → `{ ok: true, url, status, contentType, text }` (text selalu ada)
 *   - gagal   → `{ ok: false, error, status?, url, message? }`
 *
 * Discriminated union di bawah menyatakan invariant itu: pemanggil yang sudah
 * cek `page.ok === true` boleh membaca `text` sebagai string tanpa guard lagi.
 */
export type FetchResult =
  | {
      ok: true;
      url: string;
      status?: number;
      contentType?: string;
      text: string;
    }
  | {
      ok: false;
      error: string;
      status?: number;
      url?: string;
      message?: string;
      contentType?: string;
    };

export interface ExecuteWebDeps {
  searchWeb?: (query: string) => Promise<SearchResult>;
  fetchWebPage?: (url: string) => Promise<FetchResult>;
}

export async function executeSearch(query: string, deps: ExecuteWebDeps = {}): Promise<SearchResult> {
  const fn = (deps.searchWeb || searchWeb) as (q: string) => Promise<SearchResult>;
  return fn(query);
}

export async function executeFetch(url: string, deps: ExecuteWebDeps = {}): Promise<FetchResult> {
  const fn = (deps.fetchWebPage || fetchWebPage) as (u: string) => Promise<FetchResult>;
  return fn(url);
}
