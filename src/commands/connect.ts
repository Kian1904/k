// lib/commands/connect.ts - /connect command handler: MCP plugin manager

import { listConnections, addConnection, toggleConnection } from '../../mcp/registry.js';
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

/** Entry katalog connector. */
interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  url: string;
  apiKey?: string | null;
  authType?: string;
}

/**
 * Handle /connect command.
 * @param arg - argumen setelah "/connect " (bisa string kosong)
 * @returns true kalau state connector berubah (perlu rediscover tools)
 */
export async function handleConnect(arg?: string): Promise<boolean> {
  const parts = (arg || '').trim().split(/\s+/).filter(Boolean);
  const sub = (parts[0] || '').toLowerCase();

  const listConn = listConnections as () => Connection[];
  const addConn = addConnection as (input: { name: string; url: string; active?: boolean; apiKey?: string }) => Connection;
  const toggleConn = toggleConnection as (name: string) => boolean;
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

    print('info', '/mcp add <url> | /mcp add catalog <id> | /mcp info <name>');
    return false;
  }

  // /mcp add <url>           — tambah URL custom
  // /mcp add catalog <id>    — tambah dari catalog
  // /mcp add (tanpa arg)     — catalog picker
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
      avail.forEach(c => printBlock(`  ${c.id} — ${c.name} (${c.authType || 'key'})`));
      print('info', '/mcp add catalog <id>');
      print('info', 'Atau custom: /mcp add https://...');
      return false;
    }

    // /mcp add catalog <id>
    if (rest[0] === 'catalog') {
      const id = (rest[1] || '').trim().toLowerCase();
      if (!id) {
        print('warn', 'contoh: /mcp add catalog firecrawl');
        return false;
      }
      const cat = resolveCat();
      const known = new Set(listConn().map(c => c.name));
      const entry = cat.find(c => c.id === id);
      if (!entry) {
        print('warn', `"${id}" gak ketemu atau env-nya belum diisi.`);
        return false;
      }
      if (known.has(entry.name)) {
        print('warn', `"${entry.name}" udah ditambahkan.`);
        return false;
      }
      const conn = addConn({ name: entry.name, url: entry.url, active: true, apiKey: entry.apiKey || undefined });
      print('connect', `${conn.name} ditambahkan dari catalog (${conn.url}).`);
      return true;
    }

    // M110 fix: /mcp add <id> (tebakan paling wajar) — cocokkan dulu ke id
    // katalog sebelum dianggap URL. Dulu `/mcp add exa` ditolak.
    if (rest[0] !== 'catalog') {
      const tryId = rest[0].trim().toLowerCase();
      const catAll = resolveCat();
      const byId = catAll.find(c => c.id.toLowerCase() === tryId);
      if (byId) {
        const knownNames = new Set(listConn().map(c => c.name));
        if (knownNames.has(byId.name)) {
          print('warn', `"${byId.name}" udah ditambahkan.`);
          return false;
        }
        const conn = addConn({ name: byId.name, url: byId.url, active: true, apiKey: byId.apiKey || undefined });
        print('connect', `${conn.name} ditambahkan dari catalog (${conn.url}).`);
        return true;
      }
    }

    // /mcp add <url>
    const url = rest[0];
    if (!/^https?:\/\//i.test(url)) {
      print('warn', `"${url}" bukan id katalog dan bukan URL.`);
      print('info', 'pakai /mcp add catalog <id> atau /mcp add https://...');
      return false;
    }
    const known = resolveCat().find(c => c.url === url);
    const name = known ? known.name : url.replace(/^https?:\/\//, '').split('/')[0];
    const conn = addConn({ name, url, active: true });
    print('connect', `${conn.name} ditambahkan (${conn.url}).`);
    return true;
  }

  // /mcp info <name> — detail tools + cek konektivitas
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

  print('warn', `subcommand gak dikenal: "${sub}". pakai: /mcp [list | add | info]`);
  return false;
}
