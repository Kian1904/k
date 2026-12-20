// src/core/mcp-tools.ts — M86 (WS-4 T3) MCP-first: MCP tool jadi warga kelas
// satu di prompt agent.
//
// Dua hal yang diselesaikan di sini:
// 1. Daftar MCP tool harus masuk prompt TANPA membakar konteks: server MCP
//    bisa punya puluhan tool dengan schema besar. Formatter ini memotong
//    (jumlah tool, panjang deskripsi, jumlah param, total karakter).
// 2. Model cenderung mengerjakan ulang tool MCP pakai bash/web. Aturan
//    MCP_FIRST_RULE menyuruh: kalau ada tool MCP yang cocok → mcp_call.
//
// Juga: refresh pool saat model menyebut tool yang tidak ada di pool (pool
// basi — server reconnect / tool baru) — sekali coba ulang, bukan langsung
// error. Helper-nya murni (discover/filter di-inject) supaya bisa dites tanpa
// jaringan.

export interface McpToolLike {
  name: string;
  description?: string;
  inputSchema?: {
    properties?: Record<string, { description?: string; type?: string }>;
    required?: string[];
  };
  _serverName?: string;
  _serverUrl?: string;
  [k: string]: unknown;
}

export interface FormatMcpToolsOptions {
  /** Maks tool yang ditampilkan di prompt (default 24). */
  maxTools?: number;
  /** Maks total karakter daftar (default 6000). */
  maxChars?: number;
  /** Maks panjang deskripsi per tool (default 180). */
  maxDescription?: number;
  /** Maks param yang ditulis per tool (default 12). */
  maxParams?: number;
}

export const DEFAULT_MAX_MCP_TOOLS = 24;
export const DEFAULT_MAX_MCP_PROMPT_CHARS = 6000;
export const DEFAULT_MAX_MCP_DESCRIPTION = 180;
export const DEFAULT_MAX_MCP_PARAMS = 12;

export const MCP_FIRST_RULE = 'ATURAN MCP-FIRST: kalau ada MCP tool yang cocok di daftar "MCP Tools yang tersedia" untuk kebutuhanmu, WAJIB pakai ACTION: mcp_call dengan TOOL itu — jangan kerjakan manual pakai bash/web_fetch/web_search. Kalau tidak ada yang cocok, baru pakai aksi built-in.';

function clip(text: unknown, max: number): string {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * Format daftar MCP tool jadi teks prompt yang dibatasi.
 * @returns string atau null kalau tidak ada tool.
 */
export function formatMcpToolsForPrompt(
  tools: McpToolLike[] | null | undefined,
  opts: FormatMcpToolsOptions = {}
): string | null {
  if (!tools || tools.length === 0) return null;

  const maxTools = Math.max(1, opts.maxTools ?? DEFAULT_MAX_MCP_TOOLS);
  const maxChars = Math.max(200, opts.maxChars ?? DEFAULT_MAX_MCP_PROMPT_CHARS);
  const maxDescription = Math.max(20, opts.maxDescription ?? DEFAULT_MAX_MCP_DESCRIPTION);
  const maxParams = Math.max(1, opts.maxParams ?? DEFAULT_MAX_MCP_PARAMS);

  const lines: string[] = [];
  let used = 0;
  let shown = 0;

  for (const t of tools) {
    if (shown >= maxTools) break;

    const name = t?.name || '(tanpa nama)';
    const server = t?._serverName ? ` [${t._serverName}]` : '';
    let line = `- ${name}${server}: ${clip(t?.description || '(tanpa deskripsi)', maxDescription)}`;

    const props = t?.inputSchema?.properties;
    if (props && typeof props === 'object') {
      const entries = Object.entries(props);
      const required = new Set(t?.inputSchema?.required || []);
      const params = entries.slice(0, maxParams).map(([k, v]) => {
        const req = required.has(k) ? ' (wajib)' : '';
        return `${k}${req}: ${clip(v?.description || v?.type || '', 80)}`;
      });
      if (params.length) {
        line += ` | PARAMS: {${params.join(', ')}${entries.length > maxParams ? `, … +${entries.length - maxParams}` : ''}}`;
      }
    }

    // Kalau baris ini bikin total lewat batas, stop (jangan potong di tengah baris).
    if (used + line.length + 1 > maxChars && lines.length > 0) break;
    lines.push(line);
    used += line.length + 1;
    shown++;
  }

  const rest = tools.length - shown;
  if (rest > 0) {
    lines.push(`- … dan ${rest} tool lain (tidak ditampilkan; sebut nama + TOOL apa adanya kalau perlu)`);
  }
  return lines.join('\n');
}

/** Nama tool dari pool (buat pesan error yang membantu model memilih). */
export function mcpToolNames(tools: McpToolLike[] | null | undefined): string[] {
  if (!Array.isArray(tools)) return [];
  return tools.map((t) => String(t?.name || '')).filter(Boolean);
}

/** Apakah error callTool = tool tidak ada di pool (pool mungkin basi). */
export function isUnknownMcpToolError(message: unknown): boolean {
  return /tidak ditemukan di pool/i.test(String(message ?? ''));
}

export interface RefreshMcpPoolDeps {
  discover: () => Promise<McpToolLike[]>;
  filter: (tools: McpToolLike[], allow: string[] | null | undefined) => McpToolLike[];
}

/**
 * Refresh pool MCP sekali (dipanggil kalau model menyebut tool yang tidak
 * dikenal). Gagal / kosong → kembalikan pool lama, jangan hapus apa pun.
 */
export async function refreshMcpPoolOnce(
  current: McpToolLike[],
  agentMcpTools: string[] | null | undefined,
  deps: RefreshMcpPoolDeps
): Promise<{ tools: McpToolLike[]; refreshed: boolean }> {
  try {
    const fresh = await deps.discover();
    const allowed = deps.filter(Array.isArray(fresh) ? fresh : [], agentMcpTools);
    if (!allowed || allowed.length === 0) return { tools: current, refreshed: false };
    return { tools: allowed, refreshed: true };
  } catch {
    return { tools: current, refreshed: false };
  }
}
