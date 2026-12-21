/**
 * mcp/client.js — Multi-server MCP client
 * Replace lib/mcp.js setelah ini selesai ditest.
 *
 * @typedef {Object} McpTool
 * @property {string} name
 * @property {string} description
 * @property {Object} inputSchema
 * @property {string} _serverName   - dari server mana tool ini berasal
 * @property {string} _serverUrl    - URL server asalnya
 */

import { getActiveConnections, getConnection, updateTools } from './registry.js';

const TIMEOUT_MS = 15000;

// Session ID per server (Streamable HTTP transport bisa stateful — server ngasih
// mcp-session-id di response initialize, kita wajib kirim balik di request setelahnya).
const sessionIds = new Map(); // url -> sessionId

/**
 * Ambil satu pesan JSON-RPC dari body SSE secara INCREMENTAL.
 *
 * M110 fix: dulu `await res.text()` — menunggu stream TUTUP. Server Streamable
 * HTTP boleh menahan stream tetap terbuka sesudah mengirim event JSON-RPC-nya
 * (DeepWiki, Firecrawl) → kena timeout 15 dtk padahal jawabannya sudah datang.
 * Sekarang baca per chunk, parse event SSE satu per satu, berhenti begitu
 * dapat JSON-RPC dengan id yang cocok, lalu batalkan reader.
 *
 * @param {Response} res
 * @param {number} expectedId
 */
async function readSseJsonRpc(res, expectedId) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const handleEvent = (rawEvent) => {
    // event bisa punya beberapa baris "data:" — gabung dengan newline
    const dataLines = rawEvent.split(/\r?\n/).filter(l => l.startsWith('data:'));
    if (dataLines.length === 0) return null;
    const payload = dataLines.map(l => l.slice(5).trimStart()).join('\n').trim();
    if (!payload) return null;
    try {
      const msg = JSON.parse(payload);
      // notifikasi (tanpa id) → abaikan, tunggu yang punya id cocok
      if (msg && (msg.id === expectedId || (msg.result !== undefined || msg.error !== undefined))) {
        return msg;
      }
    } catch { /* bukan JSON valid → abaikan */ }
    return null;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buf += decoder.decode(value, { stream: true });
        // event SSE dipisah baris kosong
        let sepIdx;
        while ((sepIdx = buf.search(/\r?\n\r?\n/)) !== -1) {
          const rawEvent = buf.slice(0, sepIdx);
          buf = buf.slice(sepIdx).replace(/^\r?\n\r?\n/, '');
          const msg = handleEvent(rawEvent);
          if (msg) return msg;
        }
      }
      if (done) {
        // sisa buffer terakhir (stream tutup tanpa baris kosong penutup)
        if (buf.trim()) {
          const msg = handleEvent(buf);
          if (msg) return msg;
        }
        throw new Error('SSE response tidak punya data JSON valid');
      }
    }
  } finally {
    try { await reader.cancel(); } catch { /* sudah tutup */ }
  }
}

/**
 * Parse response body MCP. Server Streamable HTTP boleh balikin JSON polos ATAU
 * SSE stream (Content-Type: text/event-stream) tergantung dia pilih mode apa.
 * @param {Response} res
 * @param {number} [expectedId]
 */
async function parseMcpResponse(res, expectedId) {
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/event-stream')) {
    if (res.body && typeof res.body.getReader === 'function') {
      return readSseJsonRpc(res, expectedId);
    }
    // Fallback (body sudah dibaca / runtime tanpa reader)
    const raw = await res.text();
    const dataLines = raw.split('\n').filter(l => l.startsWith('data:'));
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try { return JSON.parse(dataLines[i].slice(5).trim()); }
      catch { /* coba baris sebelumnya */ }
    }
    throw new Error('SSE response tidak punya data JSON valid');
  }
  return res.json();
}

/** @param {string} url @param {string} method @param {Object} params @param {string|null} [apiKey] */
async function mcpRequest(url, method, params = {}, apiKey = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const reqId = Date.now() + Math.floor(Math.random() * 1000);
  const headers = {
    'Content-Type': 'application/json',
    // WAJIB kedua tipe ini, atau server Streamable HTTP balikin 406 Not Acceptable
    'Accept': 'application/json, text/event-stream'
  };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  const existingSession = sessionIds.get(url);
  if (existingSession) headers['mcp-session-id'] = existingSession;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: reqId, method, params }),
      signal: controller.signal
    });

    const newSession = res.headers.get('mcp-session-id');
    if (newSession) sessionIds.set(url, newSession);

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await parseMcpResponse(res, reqId);
    if (data.error) throw new Error(`MCP [${data.error.code}]: ${data.error.message}`);
    return data.result;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Kirim notifikasi JSON-RPC (tanpa id) — mis. `notifications/initialized`
 * sesudah initialize, sesuai spesifikasi MCP. Server jawab 202/204 tanpa body.
 * @param {string} url @param {string} method @param {Object} params @param {string|null} [apiKey]
 */
async function mcpNotify(url, method, params = {}, apiKey = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  const existingSession = sessionIds.get(url);
  if (existingSession) headers['mcp-session-id'] = existingSession;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', method, params }),
      signal: controller.signal,
    });
    const newSession = res.headers.get('mcp-session-id');
    if (newSession) sessionIds.set(url, newSession);
    // body diabaikan — notifikasi gak punya balasan
    try { await res.body?.cancel(); } catch { /* ignore */ }
  } catch { /* notifikasi best-effort: gagal bukan fatal */ }
  finally { clearTimeout(timer); }
}

/**
 * Discover tools dari semua active connections (parallel) + status per koneksi.
 * M110: error discovery TIDAK ditelan lagi — tiap koneksi punya status
 * ok/gagal + alasan, biar UI bisa bedain "server mati" vs "0 tools".
 *
 * @returns {Promise<{ tools: McpTool[], statuses: Array<{ name: string, url: string, ok: boolean, count: number, error?: string }> }>}
 */
export async function discoverToolsWithStatus() {
  const connections = getActiveConnections();
  if (connections.length === 0) return { tools: [], statuses: [] };

  const results = await Promise.all(
    connections.map(async conn => {
      try {
        await mcpRequest(conn.url, 'initialize', {
          protocolVersion: '2024-11-05',
          clientInfo: { name: "K'", version: '1.0.0' },
          capabilities: {}
        }, conn.apiKey);
        // M110: notifikasi initialized wajib sebelum tools/list (spec MCP).
        await mcpNotify(conn.url, 'notifications/initialized', {}, conn.apiKey);
        const result = await mcpRequest(conn.url, 'tools/list', {}, conn.apiKey);
        const tools = (result.tools || []).map(t => ({
          ...t,
          _serverName: conn.name,
          _serverUrl: conn.url,
        }));
        updateTools(conn.name, tools);
        return {
          tools,
          status: { name: conn.name, url: conn.url, ok: true, count: tools.length },
        };
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        console.warn(`[MCP] ${conn.name} gagal: ${message}`);
        try { updateTools(conn.name, []); } catch { /* best-effort */ }
        return {
          tools: [],
          status: { name: conn.name, url: conn.url, ok: false, count: 0, error: message },
        };
      }
    })
  );

  return {
    tools: results.flatMap(r => r.tools),
    statuses: results.map(r => r.status),
  };
}

/**
 * Discover tools dari semua active connections (parallel).
 * @returns {Promise<McpTool[]>}
 */
export async function discoverTools() {
  const { tools } = await discoverToolsWithStatus();
  return tools;
}

/**
 * Call tool by name. Client tau harus ke server mana dari metadata tool.
 * @param {string} name
 * @param {Object} args
 * @param {McpTool[]} toolPool - dari discoverTools()
 * @returns {Promise<string>}
 */
export async function callTool(name, args, toolPool) {
  const tool = toolPool.find(t => t.name === name);
  if (!tool) throw new Error(`Tool "${name}" tidak ditemukan di pool.`);

  const conn = getConnection(tool._serverName);
  const apiKey = conn?.apiKey || null;

  const result = await mcpRequest(tool._serverUrl, 'tools/call', {
    name,
    arguments: args
  }, apiKey);
  return result.content?.map(c => c.text || '').join('\n') || JSON.stringify(result);
}
