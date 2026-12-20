// tests/test-plugins-m92.mjs — M92: plugin tool loader (DSH-style) + preset mode.
//
// Contract:
//  - ~/.kian_data/plugins/*.mjs export {name, summary, format, run} → masuk registry,
//    prompt (ACTION_FORMAT), parser, dan bisa dieksekusi lewat runTask.
//  - state file ~/.kian_data/plugins.json: {disabled:[], mode:'minimal|standard|full'}
//  - /plugin list|reload|enable|disable|mode|path
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m92-'));
process.env.HOME = TMP;
process.env.K_STREAM = '0';
delete process.env.KIAN_WORKSPACE;
// matikan env plugin-state yang mungkin nyangkut dari shell
for (const k of ['KIAN_TOOL_MODE', 'KIAN_PLUGINS']) delete process.env[k];

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

const {
  loadPlugins, listPlugins, getPlugin, parsePluginArgs, pluginsDir, pluginStatePath,
  setPluginEnabled, setToolModePersisted, readPluginState, ensurePluginsLoaded,
} = await import('../src/core/plugins.ts');
const {
  listTools, listAllTools, toolNames, getToolMode, setToolMode, registryVersion,
} = await import('../src/core/tool-registry.ts');
const { getSystemPrompt, getActionFormat } = await import('../src/prompts/system.js');
const { planStep } = await import('../src/plan.ts');
const { runTask } = await import('../src/run-task.ts');
const { handlePlugin } = await import('../src/commands/plugin.ts');
const { discoverWorkspaceRoot } = await import('../src/core/workspace.ts');

discoverWorkspaceRoot(TMP, { preferStart: true });

async function capture(fn) {
  const chunks = [];
  const orig = process.stdout.write.bind(process.stdout);
  process.stdout.write = (c, ...a) => { chunks.push(String(c)); return orig(c, ...a); };
  try { const result = await fn(); return { result, stdout: chunks.join('') }; }
  finally { process.stdout.write = orig; }
}

try {
  // ── 1. parsePluginArgs ────────────────────────────────────────────────────
  {
    const args = parsePluginArgs('REASONING: sapa user\nACTION: hello\nTARGET: Kian\nCATATAN: halo\nCODE: |\n  baris satu\n  baris dua');
    check('parsePluginArgs: field biasa masuk args', args.TARGET === 'Kian' && args.CATATAN === 'halo', JSON.stringify(args));
    check('parsePluginArgs: REASONING/ACTION ga masuk args', !('REASONING' in args) && !('ACTION' in args));
    check('parsePluginArgs: blok | multi-baris', args.CODE === 'baris satu\nbaris dua', JSON.stringify(args.CODE));
  }

  // ── 2. Loader ─────────────────────────────────────────────────────────────
  const dir = pluginsDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'hello.mjs'), `export default {
  name: 'hello',
  summary: 'Sapa seseorang (plugin uji)',
  format: 'Format hello:\\nREASONING: <alasan>\\nACTION: hello\\nTARGET: <nama>',
  async run({ args }) { return { ok: true, output: 'Halo ' + (args.TARGET || 'dunia') }; },
};\n`);
  fs.writeFileSync(path.join(dir, 'echo_str.mjs'), `export default {
  name: 'echo_str',
  summary: 'Balikin string apa adanya',
  format: 'Format echo_str:\\nREASONING: <alasan>\\nACTION: echo_str\\nTEKS: <teks>',
  run({ args }) { return 'ECHO:' + (args.TEKS || ''); },
};\n`);
  fs.writeFileSync(path.join(dir, 'boom.mjs'), `export default {
  name: 'boom',
  summary: 'Plugin yang selalu throw',
  format: 'Format boom:\\nREASONING: <alasan>\\nACTION: boom\\nX: <apa aja>',
  run() { throw new Error('boom gagal'); },
};\n`);
  fs.writeFileSync(path.join(dir, 'bad-name.mjs'), `export default { name: 'Bad Name', format: 'x', run() {} };\n`);
  fs.writeFileSync(path.join(dir, 'conflict.mjs'), `export default { name: 'read', format: 'x', run() {} };\n`);
  fs.writeFileSync(path.join(dir, 'norun.mjs'), `export default { name: 'norun', format: 'x' };\n`);

  const v0 = registryVersion();
  const loaded = await loadPlugins();
  check('loader: 3 plugin valid ke-load', loaded.loaded.length === 3 && ['hello', 'echo_str', 'boom'].every((n) => loaded.loaded.includes(n)), JSON.stringify(loaded.loaded));
  check('loader: plugin masuk registry + toolNames', toolNames().includes('hello') && getPlugin('hello') !== undefined);
  check('loader: registryVersion naik', registryVersion() > v0);
  check('loader: ACTION_FORMAT + system prompt memuat plugin', getActionFormat().includes('ACTION: hello') && getSystemPrompt().includes('ACTION: hello'));
  check('loader: nama invalid ditolak (bad-name)', loaded.errors.some((e) => /bad-name/.test(e.file)));
  check('loader: nama bentrok tool bawaan ditolak (read)', loaded.errors.some((e) => /bentrok/.test(e.error)));
  check('loader: plugin tanpa run ditolak', loaded.errors.some((e) => /run wajib/.test(e.error)));
  check('loader: listPlugins nampilin semua + error', listPlugins().length >= 5 && listPlugins().some((p) => p.error));
  check('loader: getPlugin("read") undefined (bawaan)', getPlugin('read') === undefined);

  // ── 3. E2E lewat runTask ─────────────────────────────────────────────────
  const realSettings = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
  const askApproval = async () => ({ approved: true, condition: null });
  const noop = () => {};
  async function makeServer(replies) {
    let i = 0;
    const srv = http.createServer((req, res) => {
      let b = ''; req.on('data', (c) => (b += c));
      req.on('end', () => {
        const content = replies[Math.min(i, replies.length - 1)]; i++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    return { srv, url: `http://127.0.0.1:${srv.address().port}/v1` };
  }
  const DONE = 'REASONING: beres\nACTION: done\nSUMMARY: Selesai.';
  async function scenario(replies, instruction) {
    const s = await makeServer(replies);
    fs.writeFileSync(SETTINGS, JSON.stringify([{ name: 'mock', baseUrl: s.url, apiKey: 'x', model: 'm', active: true }]));
    const origCwd = process.cwd(); process.chdir(TMP);
    try {
      return await capture(() => runTask(instruction, null, [], null, { tasks: 0, actions: 0 }, noop, noop, () => false, askApproval, null, undefined));
    } finally { process.chdir(origCwd); s.srv.close(); }
  }
  try {
    const r1 = await scenario(['REASONING: sapa\nACTION: hello\nTARGET: Kian', DONE], 'Sapa Kian pakai plugin hello');
    check('E2E plugin: output plugin tampil', r1.stdout.includes('Halo Kian'));

    const r2 = await scenario(['REASONING: balik\nACTION: echo_str\nTEKS: m92', DONE], 'Panggil echo_str');
    check('E2E plugin: return string juga jalan', r2.stdout.includes('ECHO:m92'));

    const r3 = await scenario(['REASONING: boom\nACTION: boom\nX: 1', DONE], 'Panggil boom');
    check('E2E plugin: throw → error ketangkep (ga crash)', r3.stdout.includes('boom gagal'));
  } finally {
    if (realSettings !== null) fs.writeFileSync(SETTINGS, realSettings, 'utf8');
    else if (fs.existsSync(SETTINGS)) fs.unlinkSync(SETTINGS);
  }

  // ── 4. Enable / disable ──────────────────────────────────────────────────
  {
    const r = await setPluginEnabled('hello', false);
    check('disable hello: ok', r.ok === true);
    check('disable hello: hilang dari registry', !toolNames().includes('hello') && getPlugin('hello') === undefined);
    check('disable hello: tetep muncul di listPlugins (off)', listPlugins().some((p) => p.name === 'hello' && p.enabled === false));
    check('disable hello: prompt ikut ga ada', !getActionFormat().includes('ACTION: hello'));
    await setPluginEnabled('hello', true);
    check('enable hello: balik ke registry', toolNames().includes('hello'));
  }

  // ── 5. Mode preset ────────────────────────────────────────────────────────
  {
    setToolMode('minimal');
    const names = toolNames();
    check('mode minimal: cuma 11 core', names.length === 11 && !names.includes('web_search') && !names.includes('python') && !names.includes('hello'), names.join(','));
    check('mode minimal: ACTION_FORMAT ikut kepotong', !getActionFormat().includes('ACTION: web_search') && getActionFormat().includes('ACTION: read'));
    check('mode minimal: system prompt ikut kepotong', !getSystemPrompt().includes('ACTION: web_search'));
    let threw = false;
    try { await planStep(async () => 'REASONING: x\nACTION: web_search\nQUERY: a', { instruction: 'x', fileSnapshot: '', history: [] }); }
    catch (e) { threw = /ACTION yang valid/.test(String(e)); }
    check('mode minimal: parser nolak action yang ga aktif', threw);

    setToolMode('standard');
    check('mode standard: semua bawaan, tanpa plugin', listTools().length === 23 && !toolNames().includes('hello'));
    setToolMode('full');
    check('mode full: plugin ikut aktif lagi', toolNames().includes('hello') && listTools().length === 26);

    const persisted = setToolModePersisted('minimal');
    check('mode persisted: state file nulis mode', persisted === 'minimal' && readPluginState().mode === 'minimal' && fs.existsSync(pluginStatePath()));
    setToolMode('full');
    // balikin state file ke full biar ga nyangkut
    setToolModePersisted('full');
    check('mode balik full: semua aktif', toolNames().includes('hello') && listTools().length === 26);
  }

  // ── 6. /plugin command ────────────────────────────────────────────────────
  {
    const l = await capture(() => handlePlugin('list'));
    check('/plugin list: nampilin hello + mode + jumlah', l.stdout.includes('hello') && l.stdout.includes('mode: full') && l.stdout.includes('tool aktif'));
    const d = await capture(() => handlePlugin('disable hello'));
    check('/plugin disable hello: jalan', d.stdout.includes('dimatikan') && !toolNames().includes('hello'));
    const e = await capture(() => handlePlugin('enable hello'));
    check('/plugin enable hello: jalan', e.stdout.includes('diaktifkan') && toolNames().includes('hello'));
    const m = await capture(() => handlePlugin('mode minimal'));
    check('/plugin mode minimal: jumlah tool aktif turun', m.stdout.includes('minimal') && toolNames().length === 11);
    await capture(() => handlePlugin('mode full'));
    const p = await capture(() => handlePlugin('path'));
    check('/plugin path: nunjukin folder plugin', p.stdout.includes(dir));
    const eq = await capture(() => handlePlugin('enable pluginyanggaada'));
    check('/plugin enable unknown: kasih warning', eq.stdout.includes('ga ada'));
  }
} catch (err) {
  fail++;
  console.log(`  FAIL EXCEPTION: ${err?.stack?.split('\n').slice(0, 8).join('\n') || err}`);
} finally {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
