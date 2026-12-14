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

  // /connect (tanpa argumen) — tampilkan active connectors + sisa catalog
  if (!sub) {
    const active = listConn();
    print('connect', 'Connector kamu:');
    if (active.length === 0) {
      printBlock('(belum ada connector ditambahkan)');
    } else {
      active.forEach(c => {
        const status = c.active ? 'ON ' : 'OFF';
        printBlock(`[${status}] ${c.name} — ${c.url}  (${c.tools.length} tools)`);
      });
    }

    const known = new Set(active.map(c => c.name));
    const remaining = resolveCat().filter(c => !known.has(c.name));
    printBlock('');
    print('connect', 'Catalog (belum ditambahkan):');
    if (remaining.length === 0) {
      printBlock('(kosong, atau semua sudah ditambahkan)');
    } else {
      remaining.forEach(c => printBlock(`${c.name} — ${c.description}`));
    }

    print('info', '/connect add <url>  |  /connect toggle <name>');
    return false;
  }

  // /connect add <url>                — nama otomatis dari catalog/hostname
  // /connect add <name...> <url>      — nama custom (spasi boleh di nama)
  if (sub === 'add') {
    let rest = parts.slice(1);
    let apiKey: string | undefined;
    const keyFlagIdx = rest.findIndex(p => p.startsWith('--key='));
    if (keyFlagIdx >= 0) {
      apiKey = rest[keyFlagIdx].slice('--key='.length);
      rest = rest.filter((_, i) => i !== keyFlagIdx);
    }
    if (rest.length === 0) {
      print('warn', 'butuh url. contoh: /connect add https://example.com/mcp');
      print('info', 'nama custom: /connect add My Server https://example.com/mcp --key=abc123');
      return false;
    }

    const url = rest[rest.length - 1];
    if (!/^https?:\/\//i.test(url)) {
      print('warn', `bagian terakhir (selain --key=) harus url (http/https): "${url}"`);
      return false;
    }

    const customName = rest.slice(0, -1).join(' ').trim();
    const known = resolveCat().find(c => c.url === url);
    const name = customName || (known ? known.name : url.replace(/^https?:\/\//, '').split('/')[0]);

    const existing = listConn().find(c => c.name === name);
    if (existing && existing.url !== url) {
      print('warn', `nama "${name}" udah dipakai connector lain (${existing.url}). Pakai nama beda.`);
      return false;
    }

    const conn = addConn({ name, url, active: true, apiKey });
    print('connect', `${conn.name} ditambahkan (${conn.url})${apiKey ? ' dengan API key' : ''}.`);
    return true;
  }

  // /connect catalog           — daftar connector dari catalog yang env-nya siap
  // /connect catalog add <id>  — tambahkan connector catalog by id
  if (sub === 'catalog') {
    const resolved = resolveCat();
    const known = new Set(listConn().map(c => c.name));
    const candidates = resolved.filter(c => !known.has(c.name));

    if (parts.length === 1) {
      print('connect', 'Catalog siap pakai (env terisi):');
      if (candidates.length === 0) {
        printBlock('(kosong — isi env dulu, mis. MCP_SERVER_URL di .env)');
      } else {
        candidates.forEach(c => printBlock(`${c.id} — ${c.name}: ${c.description}`));
      }
      print('info', 'tambah: /connect catalog add <id>');
      return false;
    }

    if (parts[1].toLowerCase() === 'add') {
      const id = (parts[2] || '').trim().toLowerCase();
      if (!id) {
        print('warn', 'contoh: /connect catalog add ktools');
        return false;
      }
      const entry = candidates.find(c => c.id === id) || resolved.find(c => c.id === id);
      if (!entry) {
        print('warn', `id "${id}" gak ketemu, atau env-nya belum diisi.`);
        return false;
      }
      if (known.has(entry.name)) {
        print('warn', `"${entry.name}" udah ditambahkan.`);
        return false;
      }
      const conn = addConn({
        name: entry.name,
        url: entry.url,
        active: true,
        apiKey: entry.apiKey || undefined,
      });
      print('connect', `${conn.name} ditambahkan dari catalog (${conn.url}).`);
      return true;
    }

    print('warn', `subcommand catalog tidak dikenal: "${parts[1]}". pakai: /connect catalog [add <id>]`);
    return false;
  }

  // /connect key <name> <apiKey>
  if (sub === 'key') {
    const apiKey = parts[parts.length - 1];
    const name = parts.slice(1, -1).join(' ').trim();
    if (!name || !apiKey || parts.length < 3) {
      print('warn', 'contoh: /connect key K\'s Tools abc123token');
      return false;
    }

    const existing = listConn().find(c => c.name === name);
    if (!existing) {
      print('warn', `connector "${name}" tidak ditemukan.`);
      return false;
    }

    // Update API key untuk connector yang sudah ada
    addConn({ name: existing.name, url: existing.url, active: existing.active, apiKey });
    print('connect', `API key untuk ${name} diupdate.`);
    return true; // trigger rediscover pakai key baru
  }

  // /connect toggle <name>
  if (sub === 'toggle') {
    const name = parts.slice(1).join(' ');
    if (!name) {
      print('warn', 'butuh nama connector persis. contoh: /connect toggle K\'s Tools');
      return false;
    }
    try {
      const status = toggleConn(name);
      print('connect', `${name} sekarang ${status ? 'ON' : 'OFF'}.`);
      return true;
    } catch (err) {
      print('warn', (err as Error).message);
      return false;
    }
  }

  print('warn', `subcommand tidak dikenal: "${sub}". pakai: add, toggle, atau tanpa argumen.`);
  return false;
}
