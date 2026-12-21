// src/commands/mcp.ts — /mcp command handler: MCP connector manager.
// Dulu file ini bernama connect.ts dengan command /connect. Sekarang satu nama:
// /mcp. Subcommand: list | catalog | add <id|url> | info <name> | remove <name>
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
  tools: unknown[];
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

    print('info', '/mcp add <id|url> | /mcp catalog | /mcp info <name> | /mcp remove <name>');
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

  // /mcp info <name> — detail tools + status
  if (sub === 'info') {
    const name = parts.slice(1).join(' ').trim();
    if (!name) {
      print('warn', 'butuh nama connector. contoh: /mcp info firecrawl');
      return false;
    }
    const conn = listConn().find(c => c.name.toLowerCase() === name.toLowerCase());
    if (!conn) {
      print('warn', `connector "${name}" gak ketemu.`);
      return false;
    }
    print('connect', `${conn.name}:`);
    printBlock(`  URL: ${conn.url}`);
    printBlock(`  Status: ${conn.active ? '✓ ON' : '✗ OFF'}`);
    printBlock(`  Tools: ${conn.tools.length}`);
    printBlock(`  Key: ${conn.apiKey ? '✓ ada' : '—'}`);
    printBlock(`  Last: ${conn.lastConnected || '—'}`);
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

  print('warn', `subcommand gak dikenal: "${sub}". pakai: /mcp [list | catalog | add | info | remove | toggle | key]`);
  return false;
}

/** Alias lama — beberapa tes masih import nama handleConnect. */
export const handleConnect = handleMcp;
