/**
 * mcp/catalog/instabox.js — Instabox connector (M89).
 *
 * Instabox = sandbox/mesin Linux disposable (https://instabox.sh) — endpoint
 * MCP-nya Streamable HTTP di https://api.instabox.sh/mcp, auth Bearer API key
 * (key `ibk_…` dari dashboard). Tool-nya: create/exec/files/snapshots/dll.
 *
 * `url` publik (bukan rahasia) — boleh ada di source. Key WAJIB dari env
 * `MCP_INSTABOX_API_KEY` (lihat `requiresKey` di index.js: tanpa key, entry
 * tidak ditawarkan sebagai "siap pakai").
 *
 * @type {{ id: string, name: string, url: string|null, description: string, envUrlVar: string, envKeyVar: string, requiresKey: boolean }}
 */
export default {
  id: 'instabox',
  name: 'Instabox',
  url: 'https://api.instabox.sh/mcp',
  description: 'Instabox machines: create/exec/files/snapshots (butuh MCP_INSTABOX_API_KEY)',
  envUrlVar: 'MCP_INSTABOX_URL',       // opsional: override endpoint
  envKeyVar: 'MCP_INSTABOX_API_KEY',   // wajib
  requiresKey: true,
};
