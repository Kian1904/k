/**
 * mcp/registry.js — Plugin registry untuk MCP connections
 * Storage: JSON di ~/.kian_data/connections.json (fallback ~/.krouter_data lama)
 * TS-ready: pakai JSDoc untuk type annotations
 */

import fs from 'fs';
import path from 'path';
import os from 'os';

// M46: pakai folder lama kalau ada, biar koneksi MCP hasil setup sebelumnya
// gak hilang setelah rename.
// M91 fix: Windows os.homedir() baca USERPROFILE, bukan HOME — hormati HOME
// dulu supaya test/sandbox (dan user yang override HOME) tetap terisolasi.
function homeDir() {
  return process.env.HOME || os.homedir();
}

function resolveDataDir() {
  const nextDir = path.join(homeDir(), '.kian_data');
  const legacyDir = path.join(homeDir(), '.krouter_data');
  if (fs.existsSync(nextDir)) return nextDir;
  if (fs.existsSync(legacyDir)) return legacyDir;
  return nextDir;
}

// M97: path di-resolve lazy tiap fungsi, biar test bisa override HOME kapan aja.
function connectionsPath() {
  return path.join(resolveDataDir(), 'connections.json');
}

/**
 * @typedef {Object} McpTool
 * @property {string} name
 * @property {string} description
 * @property {Object} inputSchema
 */

/**
 * @typedef {Object} McpConnection
 * @property {string} name        - Human-readable name (e.g. "K's Tools")
 * @property {string} url         - MCP server endpoint URL
 * @property {boolean} active     - Apakah connector ini aktif
 * @property {McpTool[]} tools    - Tools yang di-cache dari last discovery
 * @property {string} addedAt     - ISO timestamp kapan ditambahkan
 * @property {string|null} lastConnected - ISO timestamp last successful connect
 * @property {string|null} apiKey        - Bearer token/API key, kalau server butuh auth
 */

/** @returns {{ connections: McpConnection[] }} */
function loadStore() {
  const dp = connectionsPath();
  const dd = path.dirname(dp);
  if (!fs.existsSync(dd)) fs.mkdirSync(dd, { recursive: true });
  if (!fs.existsSync(dp)) return { connections: [] };
  try {
    return JSON.parse(fs.readFileSync(dp, 'utf8'));
  } catch {
    return { connections: [] };
  }
}

/** @param {{ connections: McpConnection[] }} store */
function saveStore(store) {
  fs.writeFileSync(connectionsPath(), JSON.stringify(store, null, 2), 'utf8');
}

// ── Public API ────────────────────────────────────────────────────────────────

/** @returns {McpConnection[]} */
export function listConnections() {
  return loadStore().connections;
}

/** @returns {McpConnection[]} */
export function getActiveConnections() {
  return loadStore().connections.filter(c => c.active);
}

/** @param {string} name @returns {McpConnection|undefined} */
export function getConnection(name) {
  return loadStore().connections.find(c => c.name === name);
}

/**
 * Tambah atau update connection.
 * @param {{ name: string, url: string, active?: boolean }} opts
 * @returns {McpConnection}
 */
export function addConnection({ name, url, active = true, apiKey }) {
  const store = loadStore();
  const existing = store.connections.findIndex(c => c.name === name);
  const prev = existing >= 0 ? store.connections[existing] : {};
  /** @type {McpConnection} */
  const conn = {
    tools: [],
    addedAt: new Date().toISOString(),
    lastConnected: null,
    apiKey: null,
    ...prev,
    // Override nama/url/active tiap kali; apiKey cuma ke-override kalau dikirim eksplisit
    name, url, active,
    apiKey: apiKey !== undefined ? apiKey : (prev.apiKey ?? null)
  };
  if (existing >= 0) store.connections[existing] = conn;
  else store.connections.push(conn);
  saveStore(store);
  return conn;
}

/**
 * Toggle active status.
 * @param {string} name
 * @returns {boolean} status baru
 */
export function toggleConnection(name) {
  const store = loadStore();
  const conn = store.connections.find(c => c.name === name);
  if (!conn) throw new Error(`Connector "${name}" tidak ditemukan.`);
  conn.active = !conn.active;
  saveStore(store);
  return conn.active;
}

/**
 * Update cached tools setelah discovery.
 * @param {string} name
 * @param {McpTool[]} tools
 */
export function updateTools(name, tools) {
  const store = loadStore();
  const conn = store.connections.find(c => c.name === name);
  if (!conn) return;
  conn.tools = tools;
  conn.lastConnected = new Date().toISOString();
  saveStore(store);
}

/**
 * Hapus connection.
 * @param {string} name
 */
export function removeConnection(name) {
  const store = loadStore();
  store.connections = store.connections.filter(c => c.name !== name);
  saveStore(store);
}

/** @returns {string} path ke connections.json */
export function getRegistryPath() {
  return connectionsPath();
}
