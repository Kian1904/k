// src/commands/tools.ts — /tools command (M83 WS-4 T2; M86 WS-4 T3: + MCP pool).
//
// /tools           → daftar semua action di tool registry + ringkasan MCP tools
// /tools <kata>    → filter nama/summary (action registry) DAN nama/deskripsi MCP
// /tools mcp       → daftar MCP tool yang tersedia di pool (dari MCP server)
//
// Written by K'

import { listTools } from '../core/tool-registry.ts';
import { print, printBlock } from '../ui.js';

/** Bentuk minimal MCP tool yang ditampilkan (lihat mcp/client.js discoverTools). */
export interface McpToolSummary {
  name: string;
  description?: string;
  _serverName?: string;
}

export function handleTools(arg?: string, mcpTools: McpToolSummary[] = []): void {
  const q = (arg ?? '').trim().toLowerCase();
  const all = listTools();
  const mcp = (Array.isArray(mcpTools) ? mcpTools : []).filter((t) => t && t.name);
  const mcpOnly = q === 'mcp';

  const hits = mcpOnly
    ? []
    : q
      ? all.filter((t) => t.name.includes(q) || t.summary.toLowerCase().includes(q))
      : all;
  const mcpHits = mcpOnly
    ? mcp
    : q
      ? mcp.filter((t) => t.name.toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q))
      : mcp;

  if (!hits.length && !mcpHits.length) {
    print('warn', `Ga ada tool yang cocok dengan "${q}".`);
    return;
  }

  print('model', `Tool registry: ${all.length} action | MCP tools: ${mcp.length}`);
  for (const t of hits) {
    printBlock(`${t.name} [${t.group}] — ${t.summary}`, 2);
  }
  if (mcpHits.length) {
    print('mcp', `MCP tools (${mcpHits.length}):`);
    for (const t of mcpHits) {
      const server = t._serverName ? ` [${t._serverName}]` : '';
      const desc = (t.description || '(tanpa deskripsi)').replace(/\s+/g, ' ').slice(0, 140);
      printBlock(`${t.name}${server} — ${desc}`, 2);
    }
  }
}
