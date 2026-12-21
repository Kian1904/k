// M110: semua aksi tool nyata yang verified harus dihitung sebagai bukti baseline.
// Bug asal: read/list_dir/glob/grep/todo/ask_user/remember/make_tool/mcp_call gak
// set verified:true, dan evidence.ts cuma hitung sebagian action → task read-only
// dianggap "evidence contract belum lengkap" → done ditolak → loop.
import { evidenceForContract } from '../src/core/evidence.ts';
import { buildTaskContract, contractBlocksCompletion } from '../src/task-contract.ts';
import { buildReadHistory, buildListHistory, buildRememberHistory, buildMcpHistory } from '../src/core/action-results.ts';

let pass = 0, fail = 0;
const check = (l, c, extra = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l} ${extra}`));

// 1. builder set verified true
check('buildReadHistory verified', buildReadHistory('a.txt', 'isi', null).verified === true);
check('buildListHistory verified', buildListHistory('.', 'a.txt').verified === true);
check('buildRememberHistory verified', buildRememberHistory('k', 'v').verified === true);
check('buildMcpHistory verified tanpa error', buildMcpHistory('tool', 'ok').verified === true);
check('buildMcpHistory error → verified false', buildMcpHistory('tool', 'x', 'gagal').verified === false);

// 2. setiap action nyata memenuhi baseline contract (task read-only)
const baseline = buildTaskContract('cek isi repo');
const actions = ['read', 'list_dir', 'glob', 'grep', 'todo', 'ask_user', 'remember', 'make_tool', 'mcp_call', 'python', 'node', 'rename', 'move', 'delete', 'mkdir', 'bash', 'gh'];
for (const action of actions) {
  const res = evidenceForContract([{ action, verified: true }], baseline);
  check(`baseline lolos untuk action ${action}`, contractBlocksCompletion(baseline, res).blocked === false);
}

// 3. aksi gagal / tanpa verified tetap ditolak
for (const bad of [{ action: 'read', verified: false, error: 'gagal' }, { action: 'read' }]) {
  const res = evidenceForContract([bad], baseline);
  check(`aksi gagal/tanpa verified tetap blok (${JSON.stringify(bad).slice(0, 40)})`, contractBlocksCompletion(baseline, res).blocked === true);
}

// 4. task riset tetap butuh bukti web
const riset = buildTaskContract('Riset cara kerja HTTP/2 lalu rangkum sumbernya');
check('riset: read saja tidak cukup', contractBlocksCompletion(riset, evidenceForContract([{ action: 'read', verified: true }], riset)).blocked === true);
check('riset: web_fetch cukup', contractBlocksCompletion(riset, evidenceForContract([{ action: 'web_fetch', verified: true }], riset)).blocked === false);

console.log(`\n=== HASIL TOOL-EVIDENCE: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
