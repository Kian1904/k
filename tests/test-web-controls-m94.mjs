// tests/test-web-controls-m94.mjs — M94: dropdown model/mode/agent di web UI.
//
// Kontrak:
//  - GET  /api/models → daftar provider/model buat dropdown
//  - POST /api/model  → ganti primary provider (runtime + config)
//  - GET  /api/agents → generic + role
//  - POST /api/agent  → setActiveAgent / generic
//  - ui.html punya <select> selModel/selMode/selAgent
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');
const LOCAL_CFG = path.join(ROOT, 'config.local.yaml');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m94-'));
process.env.HOME = TMP;
process.env.K_STREAM = '0';
delete process.env.KIAN_WORKSPACE;

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

const { startWebServer } = await import('../src/web/server.ts');
const { discoverWorkspaceRoot } = await import('../src/core/workspace.ts');

process.chdir(TMP);
discoverWorkspaceRoot(TMP, { preferStart: true });

const realSettings = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
const realCfg = fs.existsSync(LOCAL_CFG) ? fs.readFileSync(LOCAL_CFG, 'utf8') : null;
fs.writeFileSync(SETTINGS, JSON.stringify([{ name: 'mock', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'x', model: 'm94-model', active: true }]));

let handle = null;
try {
  handle = await startWebServer({ port: 0 });
  const base = handle.url;
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));

  // ── 1. /api/models ───────────────────────────────────────────────────────
  {
    const r = await (await fetch(base + '/api/models')).json();
    check('/api/models: daftar berisi mock', Array.isArray(r.models) && r.models.some((m) => m.name === 'mock'));
    const m = r.models.find((x) => x.name === 'mock');
    check('/api/models: tiap entry punya label+model', typeof m.label === 'string' && m.model === 'm94-model');
    check('/api/models: ada field active boolean', typeof m.active === 'boolean');
  }

  // ── 2. POST /api/model ───────────────────────────────────────────────────
  {
    const bad = await post('/api/model', { name: 'ngawur' });
    check('/api/model invalid → 400', bad.status === 400 && bad.json.ok === false);

    const ok = await post('/api/model', { name: 'mock' });
    check('/api/model → 200 ok + state baru', ok.status === 200 && ok.json.ok === true && ok.json.state?.provider === 'mock', JSON.stringify(ok.json));
    check('/api/model: label model ikut model id', String(ok.json.state?.model || '').includes('m94-model'), String(ok.json.state?.model));

    const st = await (await fetch(base + '/api/state')).json();
    check('/api/state: provider kebaca sesudah ganti', st.provider === 'mock');

    const models = (await (await fetch(base + '/api/models')).json()).models;
    check('/api/models: active nunjuk mock', models.find((x) => x.name === 'mock').active === true);
  }

  // ── 3. /api/agents + POST /api/agent ─────────────────────────────────────
  {
    const r = await (await fetch(base + '/api/agents')).json();
    const names = (r.agents || []).map((a) => a.name);
    check('/api/agents: generic + 3 role', names.includes('generic') && names.includes('researcher') && names.includes('coder') && names.includes('reviewer'), names.join(','));

    const bad = await post('/api/agent', { name: 'ngawur' });
    check('/api/agent invalid → 400', bad.status === 400 && bad.json.ok === false);

    const ok = await post('/api/agent', { name: 'coder' });
    check('/api/agent coder → state.agent coder', ok.status === 200 && ok.json.state?.agent === 'coder');
    const back = await post('/api/agent', { name: 'generic' });
    check('/api/agent generic → balik generic', back.status === 200 && back.json.state?.agent === 'generic');
  }

  // ── 4. UI punya dropdown ─────────────────────────────────────────────────
  {
    const html = await (await fetch(base + '/')).text();
    check('UI: <select> selModel/selMode/selAgent ada',
      html.includes('id="selModel"') && html.includes('id="selMode"') && html.includes('id="selAgent"'));
    check('UI: fetch /api/models + /api/agents + /api/model + /api/agent',
      html.includes("'/api/models'") && html.includes("'/api/agents'") && html.includes("'/api/model'") && html.includes("'/api/agent'"));
    check('UI: opsi mode safe/wellwell/yolo ada', html.includes('value="safe"') && html.includes('value="wellwell"') && html.includes('value="yolo"'));
  }
} catch (err) {
  fail++;
  console.log(`  FAIL EXCEPTION: ${err?.stack?.split('\n').slice(0, 8).join('\n') || err}`);
} finally {
  if (handle) await handle.close().catch(() => {});
  if (realSettings !== null) fs.writeFileSync(SETTINGS, realSettings, 'utf8');
  else if (fs.existsSync(SETTINGS)) fs.unlinkSync(SETTINGS);
  if (realCfg !== null) fs.writeFileSync(LOCAL_CFG, realCfg, 'utf8');
  else if (fs.existsSync(LOCAL_CFG)) fs.unlinkSync(LOCAL_CFG);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
