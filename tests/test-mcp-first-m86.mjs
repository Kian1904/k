// tests/test-mcp-first-m86.mjs — M86 (WS-4 T3): MCP-first.
//
// MCP tools jadi warga kelas satu: formatter prompt dibatasi (jumlah tool,
// panjang deskripsi, total karakter), aturan MCP-FIRST masuk prompt, pool
// di-refresh sekali kalau model nyebut tool yang tidak ada, /tools lihat MCP.
import {
  formatMcpToolsForPrompt, MCP_FIRST_RULE, mcpToolNames,
  isUnknownMcpToolError, refreshMcpPoolOnce,
} from '../src/core/mcp-tools.ts';
import { planStep } from '../src/plan.ts';
import { handleTools } from '../src/commands/tools.ts';
import { setUiSink } from '../src/ui.js';

let pass = 0, fail = 0;
const check = (label, cond) => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}`); }
};

const mkTool = (name, extra = {}) => ({
  name,
  description: `${name} description`,
  inputSchema: { properties: {}, required: [] },
  ...extra,
});

// ── 1. Formatter dasar ─────────────────────────────────────────────────────
check('format null → null', formatMcpToolsForPrompt(null) === null);
check('format [] → null', formatMcpToolsForPrompt([]) === null);

const one = formatMcpToolsForPrompt([
  mkTool('echo', {
    description: 'Echo teks',
    inputSchema: { properties: { text: { description: 'teks', type: 'string' } }, required: ['text'] },
  }),
]);
check('format satu tool → ada nama + deskripsi', one.includes('- echo: Echo teks'));
check('format satu tool → PARAMS + (wajib)', one.includes('text (wajib): teks'));
check('format satu tool → server tag kalau ada', formatMcpToolsForPrompt([mkTool('x', { _serverName: 'srv' })])?.includes('[srv]'));
check('deskripsi kosong → (tanpa deskripsi)', formatMcpToolsForPrompt([{ name: 'kosong' }])?.includes('(tanpa deskripsi)'));

const longDesc = 'x'.repeat(500);
const clipped = formatMcpToolsForPrompt([mkTool('panjang', { description: longDesc })], { maxDescription: 40 });
check('deskripsi dipotong ke maxDescription', clipped.includes('x'.repeat(39) + '…') && !clipped.includes('x'.repeat(60)));

// ── 2. Cap jumlah tool & total karakter ────────────────────────────────────
const banyak = Array.from({ length: 30 }, (_, i) => mkTool(`t${i}`));
const capped = formatMcpToolsForPrompt(banyak);
check('maxTools default 24 → 24 baris + sisa', capped.includes('- t23:') && !capped.includes('- t24:') && capped.includes('dan 6 tool lain'));

const charCap = formatMcpToolsForPrompt(
  Array.from({ length: 20 }, (_, i) => mkTool(`t${i}`, { description: 'y'.repeat(200) })),
  { maxChars: 400 }
);
check('maxChars memotong daftar', charCap.length < 700 && charCap.includes('tool lain'));

// ── 3. Aturan MCP-FIRST masuk prompt planStep ──────────────────────────────
check('MCP_FIRST_RULE nyebut mcp_call', MCP_FIRST_RULE.includes('mcp_call'));
check('MCP_FIRST_RULE nyebut built-in fallback', /built-in/i.test(MCP_FIRST_RULE));

let capturedPrompt = '';
const ask = async (_sys, user) => {
  capturedPrompt = user;
  return 'REASONING: x\nACTION: done\nSUMMARY: selesai';
};
await planStep(ask, {
  instruction: 'tes', fileSnapshot: '', history: [], agentMd: null,
  recentMemory: null, availableTools: [mkTool('echo')], webSearchCount: 0,
});
check('prompt memuat "MCP Tools yang tersedia"', capturedPrompt.includes('MCP Tools yang tersedia'));
check('prompt memuat MCP_FIRST_RULE', capturedPrompt.includes(MCP_FIRST_RULE));
check('prompt memuat nama tool MCP', capturedPrompt.includes('- echo:'));

await planStep(ask, {
  instruction: 'tes', fileSnapshot: '', history: [], agentMd: null,
  recentMemory: null, availableTools: [], webSearchCount: 0,
});
check('tanpa MCP tools → aturan MCP-FIRST tidak muncul', !capturedPrompt.includes('ATURAN MCP-FIRST'));

// ── 4. Error tool tak dikenal → pool refresh ───────────────────────────────
check('isUnknownMcpToolError cocok untuk pesan pool', isUnknownMcpToolError('Tool "x" tidak ditemukan di pool.'));
check('isUnknownMcpToolError false untuk error lain', !isUnknownMcpToolError('HTTP 500'));

{
  const cur = [mkTool('lama')];
  const fresh = [mkTool('baru'), mkTool('baru2')];
  const ok = await refreshMcpPoolOnce(cur, null, { discover: async () => fresh, filter: (t) => t });
  check('refresh berhasil → ganti pool', ok.refreshed && ok.tools.length === 2 && ok.tools[0].name === 'baru');

  const err = await refreshMcpPoolOnce(cur, null, {
    discover: async () => { throw new Error('down'); }, filter: (t) => t,
  });
  check('refresh gagal → pool lama utuh', !err.refreshed && err.tools === cur);

  const kosong = await refreshMcpPoolOnce(cur, null, { discover: async () => [], filter: (t) => t });
  check('refresh kosong → pool lama utuh', !kosong.refreshed && kosong.tools === cur);

  let gotAllow = null;
  await refreshMcpPoolOnce(cur, ['a', 'b'], {
    discover: async () => fresh,
    filter: (t, allow) => { gotAllow = allow; return t.slice(0, 1); },
  });
  check('filter dapat whitelist agent (mcpTools)', Array.isArray(gotAllow) && gotAllow.includes('a'));
}

check('mcpToolNames → nama doang', mcpToolNames([mkTool('a'), mkTool('b')]).join(',') === 'a,b');
check('mcpToolNames(null) → []', Array.isArray(mcpToolNames(null)) && mcpToolNames(null).length === 0);

// ── 5. /tools lihat MCP pool ───────────────────────────────────────────────
{
  const captured = [];
  setUiSink((kind, text) => captured.push({ kind, text }));
  handleTools('', [mkTool('echo', { _serverName: 'srv' })]);
  setUiSink(null);
  check('/tools nampilin jumlah MCP tools', captured.some((c) => c.text.includes('MCP tools: 1')));
  check('/tools nampilin nama MCP tool + server', captured.some((c) => c.text.includes('echo [srv]')));
}
{
  const captured = [];
  setUiSink((kind, text) => captured.push({ kind, text }));
  handleTools('mcp', [mkTool('echo', { _serverName: 'srv' })]);
  setUiSink(null);
  check('/tools mcp → daftar MCP saja', captured.some((c) => c.text.includes('echo')) && !captured.some((c) => c.text.includes('[exec]')));
}
{
  const captured = [];
  setUiSink((kind, text) => captured.push({ kind, text }));
  handleTools('zzz', []);
  setUiSink(null);
  check('/tools tanpa cocokan → warn', captured.some((c) => c.text.includes('Ga ada tool yang cocok')));
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
