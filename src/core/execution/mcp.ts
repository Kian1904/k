// Written by K'
// Core execution boundary for MCP tool calls.
import { callTool } from '../../../mcp/client.js';

/**
 * Hasil pemanggilan tool MCP adalah **STRING**, bukan objek.
 *
 * Dibuktikan dari mcp/client.js: `callTool` mengembalikan
 * `result.content?.map(c => c.text || '').join('\n') || JSON.stringify(result)`.
 * Pemanggil (run-task.ts) memakai `result.slice(...)` / `result.length`, jadi
 * tipe yang benar memang string. Sebelumnya interface ini salah mengetiknya
 * sebagai objek — ketangkep typecheck, bukan diasumsikan.
 */
export type McpCallResult = string;

export interface ExecuteMcpDeps {
  callTool?: (tool: string, args: unknown, tools: unknown) => Promise<McpCallResult>;
}

export async function executeMcp(tool: string, args: unknown, tools: unknown, deps: ExecuteMcpDeps = {}): Promise<McpCallResult> {
  const fn = (deps.callTool || callTool) as (t: string, a: unknown, p: unknown) => Promise<McpCallResult>;
  return fn(tool, args, tools);
}
