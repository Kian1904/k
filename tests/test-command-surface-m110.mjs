// M110: konsistensi permukaan command — satu sumber kebenaran.
// Bug asal: /connect masih nyangkut di repl.js, ui.js (SLASH_COMMANDS),
// help list, dan TAB completion Shell.tsx padahal command-nya sudah /mcp.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
let pass = 0, fail = 0;
const check = (l, c, x = '') => c ? (pass++, console.log(`  PASS ${l}`)) : (fail++, console.log(`  FAIL ${l}${x ? ' — ' + x : ''}`));

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const replSrc = read('src/repl.js');
const uiSrc = read('src/ui.js');
const shellSrc = read('src/renderer/Shell.tsx');
const { COMMANDS } = await import('../src/command-registry.js');

// 1. /connect sudah tidak ada di permukaan user
check('repl.js tidak ada /connect', !/['"]\/connect['"]/.test(replSrc));
check('ui.js tidak hardcode /connect', !uiSrc.includes('/connect'));
check('Shell.tsx tidak ada /connect', !shellSrc.includes("'/connect'"));
check('file src/commands/connect.ts sudah tidak ada', !fs.existsSync(path.join(ROOT, 'src/commands/connect.ts')));
check('file src/commands/mcp.ts ada', fs.existsSync(path.join(ROOT, 'src/commands/mcp.ts')));
check('repl.js pakai handleMcp', replSrc.includes('handleMcp'));

// 2. /mcp terdaftar di registry dan disebut di help
check('/mcp terdaftar di command-registry', COMMANDS.some(c => c.name === '/mcp'));
check('/mcp disebut di help repl', replSrc.includes("{ cmd: '/mcp'"));

// 3. registry urut abjad (kontrak M109c)
const names = COMMANDS.map(c => c.name);
check('command registry urut abjad', JSON.stringify(names) === JSON.stringify([...names].sort()));

// 4. SLASH_COMMANDS (completer) = registry, bukan list hardcoded
const { SLASH_COMMANDS, completer } = await import('../src/ui.js');
check('SLASH_COMMANDS jumlah = registry', SLASH_COMMANDS.length === COMMANDS.length, `${SLASH_COMMANDS.length} vs ${COMMANDS.length}`);
check('SLASH_COMMANDS isi = registry', JSON.stringify(SLASH_COMMANDS.map(c => c.cmd)) === JSON.stringify(names));
const [hits] = completer('/mc');
check('completer /mc → /mcp', hits.includes('/mcp'));
const [hitsTask] = completer('/tas');
check('completer /tas → /task', Array.isArray(hitsTask) && hitsTask.includes('/task'), JSON.stringify(hitsTask));

// 5. TAB completion TUI ambil dari COMMANDS
check('Shell.tsx TAB pakai COMMANDS', /COMMANDS\.map\(\(c\) => c\.name\)/.test(shellSrc));

// 6. subcommand handler lengkap
const mcpSrc = read('src/commands/mcp.ts');
for (const sub of ["'list'", "'catalog'", "'add'", "'info'", "'remove'", "'toggle'", "'key'"]) {
  check(`handler /mcp punya sub ${sub}`, mcpSrc.includes(`sub === ${sub}`) || mcpSrc.includes(`sub === ${sub.replace(/'/g, "'")}`));
}
check('handler /mcp ekspor handleMcp', mcpSrc.includes('export async function handleMcp'));
check('handler /mcp ekspor alias handleConnect', mcpSrc.includes('export const handleConnect = handleMcp'));

// 7. baca apiKey dari resolveCatalog (bukan process.env langsung saja)
check('/mcp add ambil apiKey dari catalog', mcpSrc.includes('entry.apiKey'));

// 8. resolveCatalog tidak membuang metadata auth (dulu semua tampil "(key)")
{
  const { resolveCatalog } = await import('../mcp/catalog/index.js');
  const cat = resolveCatalog({});
  const byId = Object.fromEntries(cat.map(c => [c.id, c]));
  check('catalog: context7 = key opsional', byId.context7?.envKeyVar === 'CONTEXT7_API_KEY' && !byId.context7?.requiresKey);
  check('catalog: deepwiki tanpa key', byId.deepwiki && !byId.deepwiki.envKeyVar);
  check('catalog: vercel oauth_device', byId.vercel?.authType === 'oauth_device');
  check('catalog: trends wajib key (disembunyikan tanpa env)', !byId.trends);
  const withKey = resolveCatalog({ TRENDS_API_KEY: 'x' });
  check('catalog: trends muncul kalau key ada', withKey.some(c => c.id === 'trends' && c.requiresKey === true));
}

console.log(`\n=== HASIL COMMAND-SURFACE: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
