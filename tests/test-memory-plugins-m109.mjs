// tests/test-memory-plugins-m109.mjs — M109: tool + skill dari memory.
// Agent bisa ACTION: make_tool → nulis plugin + skill sekaligus.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

// ── 1. skills.ts: core functions ──────────────────────────────────────────
{
  const { listSkills, writeSkill, readSkill, deleteSkill, formatSkillsForPrompt, skillsDir } = await import('../src/core/skills.ts');
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-skills-test-'));
  process.env.HOME = TMP;

  const dir = skillsDir();
  check('skillsDir returns path under HOME', dir.startsWith(TMP));
  check('listSkills awal kosong', listSkills().length === 0);

  writeSkill({ name: 'test_tool', description: 'Test description', body: 'Cara pakai: ...' });
  const skills = listSkills();
  check('listSkills returns 1 skill', skills.length === 1);
  check('skill name match', skills[0].name === 'test_tool');
  check('skill desc match', skills[0].description === 'Test description');
  check('skill body match', skills[0].body === 'Cara pakai: ...');

  const s = readSkill('test_tool');
  check('readSkill returns skill', s?.name === 'test_tool' && s?.description === 'Test description');
  check('readSkill undefined for missing', readSkill('ga_ada') === undefined);

  const fmt = formatSkillsForPrompt();
  check('formatSkillsForPrompt memuat name', fmt.includes('test_tool'));
  check('formatSkillsForPrompt memuat desc', fmt.includes('Test description'));
  check('formatSkillsForPrompt memuat ACTION: make_tool hint', fmt.includes('make_tool'));

  deleteSkill('test_tool');
  check('deleteSkill → list kosong', listSkills().length === 0);

  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}

// ── 2. tool-registry: make_tool ada ───────────────────────────────────────
{
  const { listTools, toolNames } = await import('../src/core/tool-registry.ts');
  const names = listTools().map(t => t.name);
  check('registry punya make_tool', names.includes('make_tool'));
  check('registry count 25 (24 action + done)', names.length === 25);
}

// ── 3. plan.ts: parser make_tool ──────────────────────────────────────────
{
  const { planStep } = await import('../src/plan.ts');
  const fakeAsk = async () => `REASONING: user minta tool
ACTION: make_tool
NAME: cek_baterai
SUMMARY: Cek level baterai HP
DESCRIPTION: Tool buat cek level baterai HP via termux-api
CODE: |
  const { execSync } = require('child_process');
  const out = execSync('termux-battery-status').toString();
  return { ok: true, output: out };`;
  const step = await planStep(fakeAsk, { instruction: 'bikin tool cek baterai', fileSnapshot: '', history: [] });
  check('parse: action make_tool', step.action === 'make_tool');
  check('parse: target = name', step.target === 'cek_baterai');
  check('parse: value = summary', step.value === 'Cek level baterai HP');
  check('parse: new_content = description', step.new_content && step.new_content.includes('baterai'));
  check('parse: content = code', step.content && step.content.includes('execSync'));
}

// ── 4. run-task.ts: make_tool executor ────────────────────────────────────
{
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-make-tool-test-'));
  process.env.HOME = TMP;

  // Simulasi executor run-task (fungsi make_tool handler)
  const name = 'hello_tool';
  const summary = 'Sapa seseorang';
  const code = `return { ok: true, output: \`Halo \${ctx.args.TARGET || 'dunia'}!\` };`;
  const description = 'Buat nyapa orang. Gunakan TARGET: nama.';

  // tulis plugin
  const { pluginsDir, loadPlugins, getPlugin } = await import('../src/core/plugins.ts');
  const pluginDir = pluginsDir();
  fs.mkdirSync(pluginDir, { recursive: true });
  const pluginCode = `// auto-generated: ${name}\nexport default {\n  name: '${name}',\n  summary: '${summary}',\n  format: \`Format ${name}:\\nREASONING: <alasan>\\nACTION: ${name}\\nTARGET: <nama>\`,\n  async run(ctx) {\n${code.replace(/^/gm, '    ')}\n  },\n};\n`;
  fs.writeFileSync(path.join(pluginDir, `${name}.mjs`), pluginCode, 'utf8');

  // tulis skill
  const { writeSkill, listSkills } = await import('../src/core/skills.ts');
  writeSkill({ name, description: summary, body: description + '\n\nKode:\n```js\n' + code + '\n```' });

  // reload plugin
  await loadPlugins();
  const plug = getPlugin(name);
  check('plugin terdaftar setelah reload', plug?.name === 'hello_tool');
  check('plugin summary match', plug?.summary === 'Sapa seseorang');

  const skills = listSkills();
  check('skill tersimpan', skills.some(s => s.name === 'hello_tool'));

  // jalankan plugin
  const ctx = { args: { TARGET: 'Kian' }, step: { action: name, reasoning: '' }, cwd: TMP, workspaceRoot: TMP };
  if (!plug) { fail++; console.log('  FAIL plugin tidak terdaftar'); }
  else {
    const result = await plug.run(ctx);
    const output = String(typeof result === 'string' ? result : (result.output || result.ok || ''));
    check('plugin run berhasil', output.includes('Halo Kian'));
  }

  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
}

// ── 5. summarizeEntry: make_tool ─────────────────────────────────────────
{
  const { summarizeEntry } = await import('../src/context-compaction.js');
  const line = summarizeEntry({ action: 'make_tool', target: 'cek_baterai', summary: 'tool dibuat' }, 0);
  check('summarizeEntry make_tool memuat nama tool', line.includes('cek_baterai'));
  check('summarizeEntry make_tool berisi MAKE_TOOL', line.includes('MAKE_TOOL'));
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
