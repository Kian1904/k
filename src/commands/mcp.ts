// src/commands/mcp.ts — /mcp command handler: MCP connector manager.
// Dulu file ini bernama connect.ts dengan command /connect. Sekarang satu nama:
// /mcp. Subcommand: list | catalog | add <id|url> | info <id|name> | remove <name>
// | toggle <name> | key <name> <apiKey>.

import { listConnections, addConnection, toggleConnection, removeConnection } from '../../mcp/registry.js';
import { resolveCatalog } from '../../mcp/catalog/index.js';

import { print, printBlock } from '../ui.js';

/**
 * Bentuk connector seperti yang dipakai handler ini.
 *
 * `mcp/registry.js` masih JS dan di luar `include` tsconfig, jadi importnya
 * bertipe `any`. Interface ini menyatakan SETIDAKNYA field yang benar-benar
 * dibaca di sini — supaya kalau `registry.js` berubah nama field, pemakaian
 * di file ini tetap punya jejak kontrak yang bisa dicek.
 */
interface Connection {
  name: string;
  url: string;
  active: boolean;
  apiKey?: string | null;
  tools: { name: string; description?: string }[];
  lastConnected?: string | null;
}

/** Label auth yang jujur: no-auth jangan ditulis "(key)". */
function authLabel(entry: CatalogEntry): string {
  if (entry.authType) return entry.authType;
  if (entry.requiresKey) return 'wajib key';
  if (entry.envKeyVar) return 'key opsional';
  return 'no auth';
}

/** Entry katalog connector. */
interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  url: string;
  envKeyVar?: string | null;
  apiKey?: string | null;
  requiresKey?: boolean;
  authType?: string;
}

const MAX_TOOL_DESCRIPTION = 100;

type McpInfoTarget =
  | { kind: 'connected'; connection: Connection }
  | { kind: 'catalog'; entry: CatalogEntry }
  | { kind: 'missing'; availableIds: string[] };

function normalizeMcpToken(value: string): string {
  return String(value ?? '').trim().toLowerCase();
}

/**
 * Resolve argumen /mcp info ke koneksi terpasang, entry catalog, atau tidak ketemu.
 *
 * Urutan: name koneksi (case-insensitive) → id catalog (case-insensitive),
 * dengan koneksi dicocokkan lewat entry.name atau entry.url. Kalau catalog
 * ketemu tapi belum terpasang, kembalikan entry supaya bisa tampilkan info +
 * petunjuk /mcp add — bukan error.
 */
function resolveMcpInfoTarget(
  raw: string,
  listConnections: () => Connection[],
  resolveCatalog: () => CatalogEntry[],
): McpInfoTarget {
  const query = String(raw ?? '').trim();
  const connections = listConnections();
  const catalog = resolveCatalog();

  if (!query) return { kind: 'missing', availableIds: catalog.map((c) => c.id) };

  const byName = connections.find((c) => normalizeMcpToken(c.name) === normalizeMcpToken(query));
  if (byName) return { kind: 'connected', connection: byName };

  const entry = catalog.find((c) => normalizeMcpToken(c.id) === normalizeMcpToken(query));
  if (entry) {
    const matched = connections.find(
      (c) =>
        normalizeMcpToken(c.name) === normalizeMcpToken(entry.name) ||
        normalizeMcpToken(c.url) === normalizeMcpToken(entry.url),
    );
    return matched ? { kind: 'connected', connection: matched } : { kind: 'catalog', entry };
  }

  return { kind: 'missing', availableIds: catalog.map((c) => c.id) };
}

function truncateToolDescription(text: string, max = MAX_TOOL_DESCRIPTION): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

function printInstalledMcpInfo(conn: Connection): void {
  const tools = Array.isArray(conn.tools) ? conn.tools : [];
  print('connect', `${conn.name}:`);
  printBlock(`  URL: ${conn.url}`);
  printBlock(`  Status: ${conn.active ? '✓ ON' : '✗ OFF'}`);
  printBlock(`  Key: ${conn.apiKey ? '✓ ada' : '—'}`);
  printBlock(`  Last: ${conn.lastConnected || '—'}`);

  if (tools.length === 0) {
    printBlock('  Tools: (tools belum ter-discovery)');
    printBlock('  Toggle off/on atau restart untuk rediscover.');
    return;
  }

  printBlock(`  Tools (${tools.length}):`);
  for (const tool of tools) {
    if (!tool || typeof tool.name !== 'string' || !tool.name) continue;
    const desc = tool.description ? ` — ${truncateToolDescription(tool.description)}` : '';
    printBlock(`  - ${tool.name}${desc}`);
  }
}

function printUninstalledMcpInfo(entry: CatalogEntry): void {
  print('info', `Catalog: ${entry.id}`);
  printBlock(`  Name: ${entry.name}`);
  printBlock(`  Description: ${entry.description}`);
  printBlock(`  URL: ${entry.url}`);
  printBlock(`  Auth: ${authLabel(entry)}`);
  printBlock('  Status: — belum terpasang');
  printBlock(`  Tambah: /mcp add ${entry.id}`);
}

function printMissingMcpInfo(query: string, availableIds: string[]): void {
  print('error', `connector/id "${query}" gak ketemu.`);
  if (availableIds.length === 0) {
    printBlock('Catalog kosong — isi env API key yang dibutuhkan, atau /mcp add <url>.');
    return;
  }
  printBlock(`Id catalog tersedia: ${availableIds.join(', ')}`);
  printBlock('Coba /mcp info <id> atau /mcp add <id>. Custom: /mcp add <url>.');
}

/**
 * Handle /mcp command.
 * @param arg - argumen setelah "/mcp " (bisa string kosong)
 * @returns true kalau state connector berubah (perlu rediscover tools)
 */
export async function handleMcp(arg?: string): Promise<boolean> {
  const parts = (arg || '').trim().split(/\s+/).filter(Boolean);
  const sub = (parts[0] || '').toLowerCase();

  const listConn = listConnections as () => Connection[];
  const addConn = addConnection as (input: { name: string; url: string; active?: boolean; apiKey?: string }) => Connection;
  const toggleConn = toggleConnection as (name: string) => boolean;
  const removeConn = removeConnection as (name: string) => boolean;
  const resolveCat = resolveCatalog as () => CatalogEntry[];

  // /mcp / /mcp list — daftar semua connector + catalog
  if (!sub || sub === 'list') {
    const active = listConn();
    print('connect', 'MCP connector:');
    if (active.length === 0) {
      printBlock('(belum ada)');
    } else {
      active.forEach(c => {
        const status = c.active ? '✓ ON' : '✗ OFF';
        printBlock(`[${status}] ${c.name}  ${c.url}  (${c.tools.length} tools)`);
      });
    }

    printBlock('');
    const known = new Set(active.map(c => c.name));
    const catalog = resolveCat().filter(c => !known.has(c.name));
    if (catalog.length > 0) {
      print('info', 'Catalog siap pakai:');
      catalog.forEach(c => printBlock(`  ${c.id} — ${c.name}: ${c.description}`));
      printBlock('');
    }

    print('info', '/mcp add <id|url> | /mcp catalog | /mcp info <id|name> | /mcp remove <name>');
    return false;
  }

  // /mcp catalog — isi katalog + status terpasang
  if (sub === 'catalog') {
    const cat = resolveCat();
    if (cat.length === 0) {
      print('warn', 'Catalog kosong — env API key mungkin belum diisi.');
      return false;
    }
    const known = new Set(listConn().map(c => c.name));
    print('connect', `Catalog (${cat.length}):`);
    cat.forEach(c => {
      const state = known.has(c.name) ? '✓ terpasang' : '— belum';
      printBlock(`  ${c.id.padEnd(10)} ${c.name} (${authLabel(c)}) [${state}]`);
      printBlock(`             ${c.description}`);
    });
    return false;
  }

  // /mcp add <id|url> | /mcp add catalog <id> | /mcp add (tanpa arg → picker)
  if (sub === 'add') {
    const rest = parts.slice(1);
    if (rest.length === 0) {
      const cat = resolveCat();
      const known = new Set(listConn().map(c => c.name));
      const avail = cat.filter(c => !known.has(c.name));
      if (avail.length === 0) {
        print('warn', 'Catalog kosong — semua udah ditambah atau env belum diisi.');
        return false;
      }
      print('connect', 'Pilih catalog:');
      avail.forEach(c => printBlock(`  ${c.id} — ${c.name} (${authLabel(c)})`));
      print('info', '/mcp add <id>');
      print('info', 'Atau custom: /mcp add https://...');
      return false;
    }

    // Bentuk lama "/mcp add catalog <id>" tetap diterima.
    const idArg = (rest[0] === 'catalog' ? rest[1] || '' : rest[0]).trim().toLowerCase();
    if (rest[0] === 'catalog' && !idArg) {
      print('warn', 'contoh: /mcp add catalog firecrawl');
      return false;
    }

    const known = new Set(listConn().map(c => c.name));
    const entry = resolveCat().find(c => c.id.toLowerCase() === idArg);
    if (entry) {
      if (known.has(entry.name)) {
        print('warn', `"${entry.name}" udah ditambahkan.`);
        return false;
      }
      const key = entry.apiKey || (entry.envKeyVar ? globalThis.process.env[entry.envKeyVar] : undefined);
      if (entry.requiresKey && !key) {
        print('warn', `${entry.name} butuh ${entry.envKeyVar}. Isi dulu, atau /mcp key ${entry.name} <apiKey>.`);
        return false;
      }
      const conn = addConn({ name: entry.name, url: entry.url, active: true, apiKey: key });
      print('connect', `${conn.name} ditambahkan dari catalog (${conn.url}).`);
      return true;
    }

    // /mcp add <url>
    const url = rest[rest[0] === 'catalog' ? 1 : 0];
    if (!/^https?:\/\//i.test(url)) {
      print('warn', `"${url}" bukan id katalog dan bukan URL.`);
      print('info', 'pakai /mcp add <id> atau /mcp add https://...');
      return false;
    }
    const byUrl = resolveCat().find(c => c.url === url);
    const name = byUrl ? byUrl.name : url.replace(/^https?:\/\//, '').split('/')[0];
    const conn = addConn({ name, url, active: true });
    print('connect', `${conn.name} ditambahkan (${conn.url}).`);
    return true;
  }

  // /mcp info <id|name> — detail tools + status
  if (sub === 'info') {
    const query = parts.slice(1).join(' ').trim();
    if (!query) {
      print('warn', 'butuh id atau nama connector. contoh: /mcp info firecrawl');
      return false;
    }
    const target = resolveMcpInfoTarget(query, listConn, resolveCat);
    if (target.kind === 'connected') printInstalledMcpInfo(target.connection);
    else if (target.kind === 'catalog') printUninstalledMcpInfo(target.entry);
    else printMissingMcpInfo(query, target.availableIds);
    return false;
  }

  // /mcp remove <name>
  if (sub === 'remove' || sub === 'rm') {
    const name = parts.slice(1).join(' ').trim();
    if (!name) {
      print('warn', 'butuh nama connector. contoh: /mcp remove firecrawl');
      return false;
    }
    const conn = listConn().find(c => c.name.toLowerCase() === name.toLowerCase());
    if (!conn) {
      print('warn', `connector "${name}" gak ketemu.`);
      return false;
    }
    const ok = removeConn(conn.name);
    print(ok ? 'connect' : 'error', ok ? `${conn.name} dihapus.` : `gagal hapus ${conn.name}.`);
    return ok;
  }

  // /mcp toggle <name>
  if (sub === 'toggle') {
    const name = parts.slice(1).join(' ').trim();
    if (!name) {
      print('warn', 'butuh nama connector. contoh: /mcp toggle firecrawl');
      return false;
    }
    const ok = toggleConn(name);
    print(ok ? 'connect' : 'warn', ok ? `${name} di-toggle.` : `connector "${name}" gak ketemu.`);
    return ok;
  }

  // /mcp key <name> <apiKey> — simpan API key ke connector
  if (sub === 'key') {
    const name = parts[1];
    const apiKey = parts.slice(2).join(' ').trim();
    if (!name || !apiKey) {
      print('warn', 'pakai: /mcp key <name> <apiKey>');
      return false;
    }
    const conn = listConn().find(c => c.name.toLowerCase() === name.toLowerCase());
    if (!conn) {
      print('warn', `connector "${name}" gak ketemu.`);
      return false;
    }
    addConn({ name: conn.name, url: conn.url, active: conn.active, apiKey });
    print('connect', `API key ${conn.name} disimpan.`);
    return true;
  }

  print('warn', `subcommand gak dikenal: "${sub}". pakai: /mcp [list | catalog | add | info <id|name> | remove | toggle | key]`);
  return false;
}

/** Alias lama — beberapa tes masih import nama handleConnect. */
export const handleConnect = handleMcp;
