// mcp/server.js — M110: KIAN sebagai MCP server (stdio, JSON-RPC 2.0).
//
// Kenapa: `mcp/client.js` bikin KIAN bisa *memakai* MCP tool orang lain.
// File ini kebalikannya — KIAN *jadi* server MCP, jadi Claude Code, Codex,
// Hermes, atau client MCP lain bisa manggil tool bawaan KIAN:
//   memory (remember/recall/list/evolve), skills, file ops, glob/grep,
//   shell exec, dan introspeksi (status + daftar tool agent).
//
// Transport: stdio, satu JSON object per baris (newline-delimited JSON-RPC),
// persis spec MCP stdio. STDOUT khusus protokol — log/error ke stderr.
//
// Jalankan: `kian mcp` (atau `node --import tsx mcp/server.js`).
// Daftar di client, contoh (.mcp.json / mcpServers):
//   { "mcpServers": { "kian": { "command": "kian", "args": ["mcp"] } } }
//
// Tool yang butuh akses file dibatasi ke workspace (isSafePath) — sama
// kontraknya dengan tool agent, jadi MCP client ga bisa baca ~/.ssh lewat sini.
//
// Written by K'

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { localDataDir, localNotesDir } from '../src/core/memory-paths.ts';
import { openMemoryDb, retrieveNotes } from '../src/core/memory-graph.ts';
import { evolvePass } from '../src/core/memory-evolve.ts';
import { executeRemember } from '../src/core/execution/memory.ts';
import { listSkills, readSkill, writeSkill, deleteSkill } from '../src/core/skills.ts';
import { globFiles } from '../src/core/execution/glob.ts';
import { grepFiles } from '../src/core/execution/grep.ts';
import { listTools } from '../src/core/tool-registry.ts';
import { getWorkspaceRoot, resolveWorkspacePath, discoverWorkspaceRoot } from '../src/core/workspace.ts';
import { isSafePath } from '../src/utils/fs.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROTOCOL_VERSION = '2025-06-18';
const SERVER_INFO = { name: 'kian', version: readVersion() };

function readVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

// ── Helper ───────────────────────────────────────────────────────────────────

function memoryDbPath() {
  return path.join(localDataDir(), 'memory.db');
}

function openDb() {
  const dir = localDataDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return openMemoryDb(memoryDbPath());
}

function text(t) {
  return { content: [{ type: 'text', text: String(t ?? '') }] };
}

function jsonText(obj) {
  return text(JSON.stringify(obj, null, 2));
}

function fail(msg) {
  return { content: [{ type: 'text', text: String(msg ?? 'error') }], isError: true };
}

/** Baca file relatif workspace (dengan guard isSafePath). */
function readFileLines(target, offset = 1, limit = 400) {
  if (!isSafePath(target)) return fail(`Path diblokir / di luar workspace: ${target}`);
  const resolved = resolveWorkspacePath(target);
  if (!fs.existsSync(resolved)) return fail(`File tidak ada: ${target}`);
  const st = fs.statSync(resolved);
  if (st.isDirectory()) return fail(`Itu direktori, bukan file: ${target}`);
  const raw = fs.readFileSync(resolved, 'utf8');
  const lines = raw.split('\n');
  const start = Math.max(1, Number(offset) || 1);
  const max = Math.max(1, Math.min(Number(limit) || 400, 5000));
  const slice = lines.slice(start - 1, start - 1 + max);
  const head = `${target} (${lines.length} baris, ${st.size} byte)`;
  const body = slice.map((l, i) => `${start + i}|${l}`).join('\n');
  const rest = lines.length - (start - 1 + slice.length);
  return text(rest > 0 ? `${head}\n${body}\n[...${rest} baris lagi, naikin offset]` : `${head}\n${body}`);
}

// ── Tool definitions ─────────────────────────────────────────────────────────

export const TOOLS = [
  {
    name: 'kian_status',
    description: 'Status KIAN: versi, workspace, jumlah note memory, antrian evolve, jumlah skill, jumlah tool agent.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'kian_tools',
    description: 'Daftar tool/action bawaan agent KIAN (registry) beserta ringkasan dan group-nya.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'memory_remember',
    description: 'Simpan fakta/keputusan ke memory graph KIAN. Key sama = koreksi (nilai lama di-supersede).',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'identifier snake_case, contoh: favorite_color' },
        value: { type: 'string', description: 'isi fakta' },
        context: { type: 'string', description: 'opsional: konteks kenapa diingat' },
      },
      required: ['key', 'value'],
    },
  },
  {
    name: 'memory_recall',
    description: 'Cari note memory KIAN yang relevan dengan query (keyword + recency + link expansion).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'pertanyaan / kata kunci' },
        limit: { type: 'number', description: 'maks hasil (default 5)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'memory_list',
    description: 'Daftar note memory yang masih berlaku (is_latest=1), terbaru dulu.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', description: 'default 20' } },
    },
  },
  {
    name: 'memory_evolve',
    description: 'Jalankan evolve pass memory: link antar-note, resolve konflik, decay episode basi.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'skill_list',
    description: 'Daftar skill (prosedur .md) yang tersimpan di ~/.kian_data/skills/.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'skill_read',
    description: 'Baca isi satu skill by nama.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'skill_write',
    description: 'Tulis / timpa skill (markdown + frontmatter description).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'snake_case, 2-49 char' },
        description: { type: 'string' },
        body: { type: 'string', description: 'isi prosedur markdown' },
      },
      required: ['name', 'description', 'body'],
    },
  },
  {
    name: 'skill_delete',
    description: 'Hapus skill by nama.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
  {
    name: 'file_read',
    description: 'Baca file di workspace (dengan nomor baris, offset/limit opsional).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        offset: { type: 'number', description: 'baris awal 1-indexed (default 1)' },
        limit: { type: 'number', description: 'jumlah baris (default 400)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'file_write',
    description: 'Tulis (buat / timpa) file di workspace. Parent dir dibuat otomatis.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'file_list',
    description: 'List isi direktori di workspace.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'default .' } },
    },
  },
  {
    name: 'glob_find',
    description: 'Cari file berdasar pola glob (contoh **/*.ts) di workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string' },
        path: { type: 'string', description: 'opsional: direktori awal' },
        limit: { type: 'number' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'grep_search',
    description: 'Cari teks/regex di dalam file workspace (hasil: file:baris: teks).',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string' },
        path: { type: 'string', description: 'default .' },
        include: { type: 'string', description: 'filter file, contoh *.ts' },
        limit: { type: 'number' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'shell_exec',
    description: 'Jalankan satu command shell di workspace, balikin stdout/stderr + exit code. Bisa dimatikan via env KIAN_MCP_NO_EXEC=1.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        timeout_ms: { type: 'number', description: 'default 30000, maks 120000' },
      },
      required: ['command'],
    },
  },
];

// ── Tool handlers ────────────────────────────────────────────────────────────

async function callTool(name, args = {}) {
  switch (name) {
    case 'kian_status': {
      const db = openDb();
      const notes = db.prepare('SELECT COUNT(*) AS n FROM memory_notes WHERE is_latest = 1').get();
      const queue = db.prepare('SELECT COUNT(*) AS n FROM memory_queue').get();
      return jsonText({
        name: 'kian',
        version: SERVER_INFO.version,
        workspace: getWorkspaceRoot(),
        memory: {
          notes_latest: Number(notes?.n ?? 0),
          evolve_queue: Number(queue?.n ?? 0),
          db: memoryDbPath(),
        },
        skills: listSkills().length,
        agent_tools: listTools().length,
      });
    }

    case 'kian_tools': {
      const tools = listTools().map((t) => ({ name: t.name, summary: t.summary, group: t.group }));
      return jsonText({ count: tools.length, tools });
    }

    case 'memory_remember': {
      const key = String(args.key ?? '').trim();
      const value = String(args.value ?? '').trim();
      if (!key || !value) return fail('key dan value wajib');
      executeRemember(key, value, args.context ? String(args.context) : undefined);
      return text(`Tersimpan: ${key} = ${value}`);
    }

    case 'memory_recall': {
      const db = openDb();
      const hits = retrieveNotes(db, String(args.query ?? ''), { limit: Number(args.limit) || 5 });
      if (hits.length === 0) return text('(tidak ada note yang cocok)');
      return jsonText(hits.map((n) => ({
        id: n.id,
        title: n.title,
        content: n.content,
        type: n.type,
        tags: n.tags,
        created_at: n.created_at,
      })));
    }

    case 'memory_list': {
      const db = openDb();
      const limit = Math.max(1, Math.min(Number(args.limit) || 20, 200));
      const rows = db
        .prepare('SELECT id, title, content, type, created_at FROM memory_notes WHERE is_latest = 1 ORDER BY rowid DESC LIMIT ?')
        .all(limit);
      return jsonText(rows.map((r) => ({
        id: String(r.id),
        title: String(r.title),
        content: String(r.content),
        type: String(r.type),
        created_at: String(r.created_at),
      })));
    }

    case 'memory_evolve': {
      const db = openDb();
      const res = await evolvePass(db, localNotesDir());
      return jsonText(res);
    }

    case 'skill_list': {
      const skills = listSkills().map((s) => ({ name: s.name, description: s.description }));
      return jsonText({ count: skills.length, skills });
    }

    case 'skill_read': {
      const s = readSkill(String(args.name ?? ''));
      if (!s) return fail(`skill tidak ada: ${args.name}`);
      return text(`# ${s.name}\n${s.description}\n\n${s.body}`);
    }

    case 'skill_write': {
      writeSkill({
        name: String(args.name ?? ''),
        description: String(args.description ?? ''),
        body: String(args.body ?? ''),
      });
      return text(`Skill ditulis: ${args.name}`);
    }

    case 'skill_delete': {
      const ok = deleteSkill(String(args.name ?? ''));
      return ok ? text(`Skill dihapus: ${args.name}`) : fail(`skill tidak ada: ${args.name}`);
    }

    case 'file_read':
      return readFileLines(String(args.path ?? ''), args.offset, args.limit);

    case 'file_write': {
      const target = String(args.path ?? '');
      if (!target) return fail('path wajib');
      if (!isSafePath(target)) return fail(`Path diblokir / di luar workspace: ${target}`);
      const resolved = resolveWorkspacePath(target);
      const parent = path.dirname(resolved);
      if (parent && !fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
      fs.writeFileSync(resolved, String(args.content ?? ''), 'utf8');
      const st = fs.statSync(resolved);
      return text(`Ditulis: ${target} (${st.size} byte)`);
    }

    case 'file_list': {
      const target = String(args.path ?? '.') || '.';
      if (!isSafePath(target)) return fail(`Path diblokir / di luar workspace: ${target}`);
      const resolved = resolveWorkspacePath(target);
      if (!fs.existsSync(resolved)) return fail(`Path tidak ada: ${target}`);
      const entries = fs.readdirSync(resolved, { withFileTypes: true })
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .sort();
      return text(entries.length ? entries.join('\n') : '(direktori kosong)');
    }

    case 'glob_find': {
      const base = args.path ? resolveWorkspacePath(String(args.path)) : getWorkspaceRoot();
      if (args.path && !isSafePath(String(args.path))) return fail(`Path diblokir: ${args.path}`);
      const res = globFiles(String(args.pattern ?? ''), { base, limit: Number(args.limit) || 200 });
      if (!res.ok) return fail(res.error || 'glob gagal');
      return text(res.matches.length
        ? `${res.matches.join('\n')}${res.truncated ? `\n[...${res.total - res.matches.length} lagi]` : ''}`
        : '(tidak ada file yang cocok)');
    }

    case 'grep_search': {
      if (args.path && !isSafePath(String(args.path))) return fail(`Path diblokir: ${args.path}`);
      const res = grepFiles(String(args.pattern ?? ''), {
        path: args.path ? String(args.path) : '.',
        include: args.include ? String(args.include) : undefined,
        limit: Number(args.limit) || 80,
      });
      if (!res.ok) return fail(res.error || 'grep gagal');
      if (res.matches.length === 0) return text('(tidak ada match)');
      const lines = res.matches.map((m) => `${m.file}:${m.line}: ${m.text}`);
      if (res.truncated) lines.push(`[...${res.total - res.matches.length} match lagi]`);
      return text(lines.join('\n'));
    }

    case 'shell_exec': {
      if (process.env.KIAN_MCP_NO_EXEC === '1') return fail('shell_exec dimatikan (KIAN_MCP_NO_EXEC=1)');
      const command = String(args.command ?? '').trim();
      if (!command) return fail('command wajib');
      const timeout = Math.max(1000, Math.min(Number(args.timeout_ms) || 30_000, 120_000));
      try {
        const out = execSync(command, { cwd: getWorkspaceRoot(), encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
        return text(out.trim() || '(tidak ada output)');
      } catch (err) {
        const stdout = String(err?.stdout ?? '').trim();
        const stderr = String(err?.stderr ?? '').trim();
        const code = err?.status ?? 'timeout/error';
        return fail(`exit ${code}\n${stdout}\n${stderr}`.trim());
      }
    }

    default:
      return fail(`tool tidak dikenal: ${name}`);
  }
}

// ── JSON-RPC dispatcher ──────────────────────────────────────────────────────

/**
 * Proses satu request JSON-RPC. Return response object, atau null untuk
 * notifikasi (tanpa id). Diekspor supaya bisa dites tanpa stdio.
 */
export async function handleRpc(body) {
  if (!body || typeof body !== 'object') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const { id, method, params } = body;
  const isNotification = id === undefined || id === null;
  const ok = (result) => (isNotification ? null : { jsonrpc: '2.0', id, result });
  const err = (code, message) => (isNotification ? null : { jsonrpc: '2.0', id, error: { code, message } });

  switch (method) {
    case 'initialize':
      return ok({
        protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: 'KIAN MCP server: memory graph, skills, file ops workspace, glob/grep, shell exec.',
      });

    case 'notifications/initialized':
    case 'notifications/cancelled':
      return null;

    case 'ping':
      return ok({});

    case 'tools/list':
      return ok({ tools: TOOLS });

    case 'tools/call': {
      const name = String(params?.name ?? '');
      if (!TOOLS.some((t) => t.name === name)) return err(-32602, `Unknown tool: ${name}`);
      try {
        const result = await callTool(name, params?.arguments || {});
        return ok(result);
      } catch (e) {
        return ok(fail(`${name} gagal: ${e?.message || e}`));
      }
    }

    case 'resources/list':
      return ok({ resources: [] });

    case 'prompts/list':
      return ok({ prompts: [] });

    default:
      return err(-32601, `Method not found: ${method}`);
  }
}

// ── stdio transport ──────────────────────────────────────────────────────────

export function startStdioServer({ input = process.stdin, output = process.stdout } = {}) {
  // Workspace = cwd client (atau KIAN_WORKSPACE) — sama seperti REPL.
  discoverWorkspaceRoot(process.cwd(), { preferStart: true });

  let buffer = '';
  input.setEncoding('utf8');
  input.on('data', async (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let body;
      try {
        body = JSON.parse(line);
      } catch {
        output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
        continue;
      }
      const res = await handleRpc(body);
      if (res) output.write(JSON.stringify(res) + '\n');
    }
  });
  input.on('end', () => process.exit(0));
}

// Auto-start kalau dijalankan langsung (kian mcp / node mcp/server.js).
const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  startStdioServer();
  process.stderr.write(`kian mcp server v${SERVER_INFO.version} — ${TOOLS.length} tools, stdio ready\n`);
}
