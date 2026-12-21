// tests/test-mcp-server-m110.mjs — M110: KIAN MCP server (built-in tools).
//
// Tiga lapis test:
// 1. handleRpc — dispatcher JSON-RPC langsung (tanpa stdio).
// 2. callTool — tiap tool dari 15 tool di-invoke, dicek kontrak output.
// 3. Response shape: jsonrpc: '2.0', id sama, result.content array [{type,text}].
//
// Isolasi: HOME di-set ke tmp sebelum import, jadi ~/.kian_data/ asli
// gak ke-sentuh dan memory db temporary.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0;
let fail = 0;
function check(label, cond, extra = '') {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`); }
}
function finish() {
  console.log(`\n=== HASIL MCP-SERVER-M110: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m110-'));
process.env.HOME = TMP_HOME;
process.env.KIAN_WORKSPACE = TMP_HOME;
process.env.K_MEMORY_VAULT = '';

const { handleRpc, TOOLS } = await import('../mcp/server.js');
const { listSkills, readSkill } = await import('../src/core/skills.ts');

function rpc(method, params = {}, id = 1) {
  return handleRpc({ jsonrpc: '2.0', id, method, params });
}

async function callTool(name, args = {}) {
  const res = await rpc('tools/call', { name, arguments: args }, 2);
  return res?.result;
}

try {
  // ── 1. Protocol basics ──────────────────────────────────────────────────
  console.log('\n[1] Protocol basics');
  const init = await rpc('initialize');
  check('initialize → result.protocolVersion', typeof init?.result?.protocolVersion === 'string');
  check('initialize → capabilities.tools', typeof init?.result?.capabilities?.tools === 'object');
  check('initialize → serverInfo.name === kian', init?.result?.serverInfo?.name === 'kian');

  const noop = await rpc('notifications/initialized');
  check('notification → null', noop === null);

  const ping = await rpc('ping');
  check('ping → result {}', typeof ping?.result === 'object');

  const bad = await rpc('unknown_method');
  check('unknown method → error -32601', bad?.error?.code === -32601);

  // ── 2. tools/list ──────────────────────────────────────────────────────
  console.log('\n[2] tools/list');
  const list = await rpc('tools/list');
  const tools = list?.result?.tools;
  check('tools/list → array', Array.isArray(tools));
  check('tools/list → >= 15 tool', tools.length >= 15, `dapat ${tools.length}`);
  check('tools/list → tiap tool punya name+desc', tools.every((t) => typeof t.name === 'string' && typeof t.description === 'string'));

  const names = tools.map((t) => t.name);
  const expected = ['kian_status', 'kian_tools', 'memory_remember', 'memory_recall', 'memory_list', 'memory_evolve',
    'skill_list', 'skill_read', 'skill_write', 'skill_delete', 'file_read', 'file_write', 'file_list', 'glob_find',
    'grep_search', 'shell_exec'];
  for (const n of expected) {
    check(`tools/list: ${n} ada`, names.includes(n));
  }

  // ── 3. kian_status ─────────────────────────────────────────────────────
  console.log('\n[3] kian_status');
  const status = await callTool('kian_status');
  const s = JSON.parse(status?.content?.[0]?.text || '{}');
  check('status.name === kian', s?.name === 'kian');
  check('status.version ada', typeof s?.version === 'string');
  check('status.workspace ada', typeof s?.workspace === 'string');
  check('status.memory.notes_latest >= 0', typeof s?.memory?.notes_latest === 'number');
  check('status.agent_tools > 0', (s?.agent_tools || 0) > 0);

  // ── 4. kian_tools ──────────────────────────────────────────────────────
  console.log('\n[4] kian_tools');
  const toolsResp = await callTool('kian_tools');
  const t = JSON.parse(toolsResp?.content?.[0]?.text || '{}');
  check('kian_tools.count > 0', (t?.count || 0) > 0);
  check('kian_tools.tools array', Array.isArray(t?.tools));

  // ── 5. memory_remember + memory_recall ─────────────────────────────────
  console.log('\n[5] memory_remember + memory_recall');
  const rem = await callTool('memory_remember', { key: 'm110_test', value: 'nilai uji MCP' });
  check('remember → teks tersimpan', String(rem?.content?.[0]?.text || '').includes('Tersimpan'));

  const recall = await callTool('memory_recall', { query: 'm110 test' });
  const hits = JSON.parse(recall?.content?.[0]?.text || '[]');
  check('recall → array hasil', Array.isArray(hits));
  check('recall → nemu nilai uji', hits.some((h) => h.content?.includes('nilai uji MCP')), JSON.stringify(hits));

  // ── 6. memory_list ─────────────────────────────────────────────────────
  console.log('\n[6] memory_list');
  const listNotes = await callTool('memory_list', { limit: 10 });
  const ln = JSON.parse(listNotes?.content?.[0]?.text || '[]');
  check('memory_list → array', Array.isArray(ln));
  check('memory_list → isi note', ln.length >= 1);

  // ── 7. memory_evolve ───────────────────────────────────────────────────
  console.log('\n[7] memory_evolve');
  const ev = await callTool('memory_evolve');
  const evText = String(ev?.content?.[0]?.text || '');
  check('evolve → output json atau teks', evText.length > 0);

  // ── 8. skill_list / skill_write / skill_read / skill_delete ────────────
  console.log('\n[8] skill ops');
  const sl0 = await callTool('skill_list');
  const sl0p = JSON.parse(sl0?.content?.[0]?.text || '{}');
  check('skill_list awal → 0', sl0p?.count === 0);

  const sw = await callTool('skill_write', { name: 'm110_test', description: 'Uji MCP', body: '# Test\nLangkah 1.' });
  check('skill_write → teks konfirmasi', String(sw?.content?.[0]?.text || '').includes('Skill ditulis'));

  const sr = await callTool('skill_read', { name: 'm110_test' });
  check('skill_read → isi skill', String(sr?.content?.[0]?.text || '').includes('# Test'));

  const sd = await callTool('skill_delete', { name: 'm110_test' });
  check('skill_delete → konfirmasi', String(sd?.content?.[0]?.text || '').includes('Skill dihapus'));

  const sl1 = await callTool('skill_list');
  const sl1p = JSON.parse(sl1?.content?.[0]?.text || '{}');
  check('skill_list setelah hapus → 0', sl1p?.count === 0);

  // ── 9. file_write + file_read ──────────────────────────────────────────
  console.log('\n[9] file ops');
  const fw = await callTool('file_write', { path: 'm110-file.txt', content: 'Halo dari MCP M110!' });
  check('file_write → teks konfirmasi', String(fw?.content?.[0]?.text || '').includes('Ditulis'));

  const fr = await callTool('file_read', { path: 'm110-file.txt' });
  const frText = String(fr?.content?.[0]?.text || '');
  check('file_read → isi file', frText.includes('Halo dari MCP M110!'));

  // ── 10. file_list ──────────────────────────────────────────────────────
  console.log('\n[10] file_list');
  const fl = await callTool('file_list', { path: '.' });
  const flText = String(fl?.content?.[0]?.text || '');
  check('file_list → ada m110-file.txt', flText.includes('m110-file.txt'));

  // ── 11. glob_find ──────────────────────────────────────────────────────
  console.log('\n[11] glob_find');
  const gf = await callTool('glob_find', { pattern: 'm110-*' });
  const gfText = String(gf?.content?.[0]?.text || '');
  check('glob_find → nemu file', gfText.includes('m110-file.txt'));

  // ── 12. grep_search ────────────────────────────────────────────────────
  console.log('\n[12] grep_search');
  const gs = await callTool('grep_search', { pattern: 'MCP M110' });
  const gsText = String(gs?.content?.[0]?.text || '');
  check('grep_search → nemu match', gsText.includes('m110-file.txt') || gsText.includes('MCP M110'));

  // ── 13. shell_exec ─────────────────────────────────────────────────────
  console.log('\n[13] shell_exec');
  const se = await callTool('shell_exec', { command: 'echo M110_SHELL_OK', timeout_ms: 5000 });
  const seText = String(se?.content?.[0]?.text || '');
  check('shell_exec → output echo', seText.includes('M110_SHELL_OK'));

  // ── 14. Error: unknown tool ────────────────────────────────────────────
  console.log('\n[14] error handling');
  const badTool = await rpc('tools/call', { name: 'nonexistent', arguments: {} }, 99);
  check('tools/call tool unknown → error', badTool?.error?.code === -32602, JSON.stringify(badTool?.error));

  const badCall = await callTool('file_read', {});
  check('file_read tanpa path → error', badCall?.isError === true, JSON.stringify(badCall));

  // ── 15. isError pada shell_exec gagal ──────────────────────────────────
  console.log('\n[15] shell_exec gagal');
  const failSe = await callTool('shell_exec', { command: 'exit 42', timeout_ms: 3000 });
  check('shell_exec exit 42 → isError true', failSe?.isError === true);
  const failText = String(failSe?.content?.[0]?.text || '');
  check('shell_exec exit 42 → teks exit code', failText.includes('42') || failText.includes('exit'));

} finally {
  try { fs.rmSync(TMP_HOME, { recursive: true, force: true }); } catch { /* ignore */ }
}

finish();
