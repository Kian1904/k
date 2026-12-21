// tests/test-core-tools-m91.mjs — M91: 4 core tools baru (glob, grep, todo, ask_user).
//
// Unit: globToRegExp, globFiles, grepFiles, parseTodoItems/format/summary,
//       parse step lewat planStep (mock askFn).
// E2E:  lewat runTask asli + mock provider, cek efek/output nyata.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const SETTINGS = path.join(ROOT, '.settings.json');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m91-'));
process.env.HOME = TMP;
process.env.K_STREAM = '0';
delete process.env.KIAN_WORKSPACE;

const { globFiles, globToRegExp } = await import('../src/core/execution/glob.ts');
const { grepFiles } = await import('../src/core/execution/grep.ts');
const { parseTodoItems, formatTodoList, todoSummary } = await import('../src/core/todo-list.ts');
const { planStep, buildHistoryText } = await import('../src/plan.ts');
const { runTask } = await import('../src/run-task.ts');
const { listTools, toolNames } = await import('../src/core/tool-registry.ts');
const { discoverWorkspaceRoot } = await import('../src/core/workspace.ts');

let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

discoverWorkspaceRoot(TMP, { preferStart: true });

const parse = (raw) => planStep(async () => raw, { instruction: 'x', fileSnapshot: '', history: [] });

try {
  // ── 1. registry ────────────────────────────────────────────────────────────
  check('registry punya 24 tool (23 action + done)', listTools().length === 24);
  check('4 tool baru ada: glob, grep, todo, ask_user',
    ['glob', 'grep', 'todo', 'ask_user'].every((n) => toolNames().includes(n)));

  // ── 2. globToRegExp ────────────────────────────────────────────────────────
  {
    const a = globToRegExp('**/*.ts');
    check('glob **/*.ts cocok dengan a.ts', a.test('a.ts'));
    check('glob **/*.ts cocok dengan src/x.ts', a.test('src/x.ts'));
    check('glob **/*.ts cocok dengan src/deep/y.ts', a.test('src/deep/y.ts'));
    check('glob **/*.ts tidak cocok a.js', !a.test('a.js'));
    const b = globToRegExp('*.ts');
    check('glob *.ts cocok a.ts, tidak cocok src/x.ts', b.test('a.ts') && !b.test('src/x.ts'));
    const c = globToRegExp('src/*.js');
    check('glob src/*.js cocok src/a.js, tidak src/sub/a.js', c.test('src/a.js') && !c.test('src/sub/a.js'));
    check('glob ?.md cocok a.md', globToRegExp('?.md').test('a.md'));
    const d = globToRegExp('{a,b}.txt');
    check('glob {a,b}.txt cocok a.txt & b.txt', d.test('a.txt') && d.test('b.txt') && !d.test('c.txt'));
  }

  // ── 3. globFiles ───────────────────────────────────────────────────────────
  {
    fs.mkdirSync(path.join(TMP, 'g', 'sub', 'deep'), { recursive: true });
    fs.mkdirSync(path.join(TMP, 'g', 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(TMP, 'g', 'a.txt'), 'a');
    fs.writeFileSync(path.join(TMP, 'g', 'sub', 'b.txt'), 'b');
    fs.writeFileSync(path.join(TMP, 'g', 'sub', 'deep', 'd.txt'), 'd');
    fs.writeFileSync(path.join(TMP, 'g', 'node_modules', 'c.txt'), 'c');
    fs.writeFileSync(path.join(TMP, 'g', '.env'), 'RAHASIA=1');

    const all = globFiles('g/**/*.txt');
    check('globFiles: 3 file txt, skip node_modules',
      all.ok && all.total === 3 && !all.matches.some((m) => m.includes('node_modules')),
      JSON.stringify(all.matches));
    check('globFiles: hasil terurut + relatif', all.matches[0] === 'g/a.txt' && all.matches.includes('g/sub/deep/d.txt'));
    check('globFiles: .env tidak bocor (isSafePath)', !globFiles('g/.env').matches.includes('g/.env'));
    const lim = globFiles('g/**/*.txt', { limit: 2 });
    check('globFiles: limit → truncated', lim.ok && lim.matches.length === 2 && lim.truncated && lim.total === 3);
    check('globFiles: tanpa match → total 0 ok', globFiles('g/**/*.js').total === 0);
    check('globFiles: PATTERN kosong → error', globFiles('').ok === false);
  }

  // ── 4. grepFiles ───────────────────────────────────────────────────────────
  {
    fs.mkdirSync(path.join(TMP, 's'), { recursive: true });
    fs.writeFileSync(path.join(TMP, 's', 'one.ts'), 'baris satu\nkata rahasia M91 di sini\nbaris tiga\n');
    fs.writeFileSync(path.join(TMP, 's', 'two.md'), 'tidak ada apa-apa\nKata Rahasia beda kapital\n');
    fs.writeFileSync(path.join(TMP, 's', 'bin.dat'), Buffer.from([0x4b, 0x61, 0x74, 0x61, 0x00, 0x72, 0x61, 0x68]));

    const r = grepFiles('kata rahasia', { path: 's' });
    check('grepFiles: ketemu 1 match di one.ts baris 2',
      r.ok && r.total === 1 && r.matches[0].file === 's/one.ts' && r.matches[0].line === 2,
      JSON.stringify(r.matches));
    check('grepFiles: teks match benar', r.matches[0].text.includes('kata rahasia M91'));
    check('grepFiles: case-sensitive (Kata Rahasia tidak kena)',
      grepFiles('kata rahasia', { path: 's' }).total === 1);
    const inc = grepFiles('kata', { path: 's', include: '*.md' });
    check('grepFiles: INCLUDE *.md cuma scan md', inc.ok && inc.matches.every((m) => m.file.endsWith('.md')));
    const rx = grepFiles('kata\\s+rahasia\\s+M\\d+', { path: 's' });
    check('grepFiles: regex jalan', rx.ok && rx.total === 1);
    const lit = grepFiles('kata rahasia (', { path: 's' });
    check('grepFiles: regex invalid → fallback literal (hasil 0, bukan error)', lit.ok && lit.total === 0);
    const file = grepFiles('baris', { path: 's/one.ts' });
    check('grepFiles: PATH file langsung', file.ok && file.total >= 2);
    const lim = grepFiles('baris', { path: 's/one.ts', limit: 1 });
    check('grepFiles: limit → truncated', lim.ok && lim.matches.length === 1 && lim.truncated);
    check('grepFiles: path ga ada → error', grepFiles('x', { path: 's/nope' }).ok === false);
    check('grepFiles: binary (NUL) di-skip', grepFiles('Kata', { path: 's', include: '*.dat' }).total === 0);
  }

  // ── 5. todo helpers ────────────────────────────────────────────────────────
  {
    const items = parseTodoItems('- baca file\n[x] edit\n2. test\n');
    check('parseTodoItems: 3 item, status benar',
      items.length === 3 && items[0].done === false && items[1].done === true && items[2].done === false,
      JSON.stringify(items));
    check('parseTodoItems: baris kosong / checkbox kosong di-skip', parseTodoItems('\n\n[]\n').length === 0);
    check('parseTodoItems: bullet & nomor dibuang', items[0].text === 'baca file' && items[2].text === 'test');
    const fmt = formatTodoList(items);
    check('formatTodoList: tanda [ ] / [x]', fmt.includes('[ ] 1. baca file') && fmt.includes('[x] 2. edit'));
    check('todoSummary: 1/3 selesai', todoSummary(items) === '1/3 selesai');
  }

  // ── 6. parse step (planStep lewat mock askFn) ─────────────────────────────
  {
    const g = await parse('REASONING: cari\nACTION: glob\nPATTERN: **/*.ts\nPATH: src');
    check('parse glob: pattern+path', g.action === 'glob' && g.pattern === '**/*.ts' && g.path === 'src');
    const gr = await parse('REASONING: cari teks\nACTION: grep\nPATTERN: fungsi\nPATH: src\nINCLUDE: *.ts');
    check('parse grep: pattern+path+include', gr.action === 'grep' && gr.pattern === 'fungsi' && gr.include === '*.ts');
    const t = await parse('REASONING: susun\nACTION: todo\nITEMS: |\n  - baca file\n  [x] edit\n  2. test');
    check('parse todo: 3 item status', t.action === 'todo' && t.todos.length === 3 && t.todos[1].done === true);
    const a = await parse('REASONING: tanya\nACTION: ask_user\nQUESTION: Warna apa?\nOPTIONS: biru | merah');
    check('parse ask_user: question+options', a.action === 'ask_user' && a.question === 'Warna apa?' && a.options.join(',') === 'biru,merah');
    let threw = false;
    try { await parse('REASONING: x\nACTION: glob'); } catch (e) { threw = String(e).includes('PATTERN'); }
    check('parse glob tanpa PATTERN → error jelas', threw);
  }

  // ── 7. buildHistoryText nampilin 4 action baru ─────────────────────────────
  {
    const txt = buildHistoryText([
      { action: 'glob', pattern: '**/*.ts', matches: ['a.ts', 'src/b.ts'], total: 2 },
      { action: 'grep', pattern: 'fungsi', matches: [{ file: 'src/x.ts', line: 3, text: 'function x' }], total: 1 },
      { action: 'todo', items: [{ text: 'a', done: true }, { text: 'b', done: false }] },
      { action: 'ask_user', question: 'Warna?', answer: 'biru' },
    ]);
    check('history: GLOB tampil', txt.includes('GLOB "**/*.ts"') && txt.includes('2 file') && txt.includes('src/b.ts'));
    check('history: GREP tampil', txt.includes('GREP "fungsi"') && txt.includes('src/x.ts:3: function x'));
    check('history: TODO tampil', txt.includes('TODO (1/2 selesai)') && txt.includes('[x] 1. a'));
    check('history: ASK_USER tampil', txt.includes('ASK_USER "Warna?"') && txt.includes('biru'));
  }

  // ── 8. E2E lewat runTask (mock provider) ──────────────────────────────────
  const realSettings = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
  const askApproval = async () => ({ approved: true, condition: null });
  const noop = () => {};

  async function makeServer(replies) {
    let i = 0;
    const srv = http.createServer((req, res) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        const content = replies[Math.min(i, replies.length - 1)];
        i++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    return { srv, url: `http://127.0.0.1:${srv.address().port}/v1` };
  }

  async function captureStdout(fn) {
    const chunks = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, ...args) => { chunks.push(String(chunk)); return orig(chunk, ...args); };
    try { const result = await fn(); return { result, stdout: chunks.join('') }; }
    finally { process.stdout.write = orig; }
  }

  async function scenario(replies, instruction, askUser) {
    const s = await makeServer(replies);
    fs.writeFileSync(SETTINGS, JSON.stringify([{ name: 'mock', baseUrl: s.url, apiKey: 'x', model: 'm', active: true }]));
    const origCwd = process.cwd();
    process.chdir(TMP);
    try {
      const out = await captureStdout(() => runTask(instruction, null, [], null, { tasks: 0, actions: 0 }, noop, noop, () => false, askApproval, null, askUser));
      return { ...out, requests: s.srv.listening };
    } finally {
      process.chdir(origCwd);
      s.srv.close();
    }
  }

  const DONE = 'REASONING: beres\nACTION: done\nSUMMARY: Selesai.';
  try {
    fs.mkdirSync(path.join(TMP, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(TMP, 'e2e', 'hit.txt'), 'cari kata m91e2e di dalam file ini\n');

    const g = await scenario(['REASONING: cari\nACTION: glob\nPATTERN: e2e/*.txt', DONE], 'Daftar file txt di e2e');
    check('E2E glob: nama file muncul di output', g.stdout.includes('e2e/hit.txt'));

    const gr = await scenario(['REASONING: cari\nACTION: grep\nPATTERN: kata m91e2e\nPATH: e2e', DONE], 'Cari kata m91e2e di e2e');
    check('E2E grep: hasil match tampil', gr.stdout.includes('e2e/hit.txt:1:') && gr.stdout.includes('kata m91e2e'));

    const td = await scenario(['REASONING: susun\nACTION: todo\nITEMS: |\n  - baca\n  - edit', DONE], 'Buat plan baca lalu edit');
    check('E2E todo: checklist tampil', td.stdout.includes('[ ] 1. baca') && td.stdout.includes('[ ] 2. edit'));

    let asked = null;
    const au = await scenario([
      'REASONING: tanya\nACTION: ask_user\nQUESTION: Warna apa?\nOPTIONS: biru | merah',
      DONE,
    ], 'Tanya warna favorit user', async (q, opts) => { asked = { q, opts }; return 'biru'; });
    check('E2E ask_user: callback dipanggil dengan question+options',
      asked && asked.q === 'Warna apa?' && asked.opts.join(',') === 'biru,merah');
    check('E2E ask_user: jawaban user ' + "'biru'" + ' masuk output', au.stdout.includes('biru'));

    const auFallback = await scenario([
      'REASONING: tanya\nACTION: ask_user\nQUESTION: Warna apa?',
      DONE,
    ], 'Tanya warna favorit user');
    check('E2E ask_user tanpa callback: pakai fallback asumsi', auFallback.stdout.includes('tidak menjawab'));
  } finally {
    if (realSettings !== null) fs.writeFileSync(SETTINGS, realSettings, 'utf8');
    else if (fs.existsSync(SETTINGS)) fs.unlinkSync(SETTINGS);
  }
} catch (err) {
  fail++;
  console.log(`  FAIL EXCEPTION: ${err?.stack?.split('\n').slice(0, 8).join('\n') || err}`);
} finally {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
