import 'dotenv/config';
import { discoverWorkspaceRoot } from './src/core/workspace.js';
import { startREPL } from './src/repl.js';
import { PROVIDER_NAMES } from './src/providers.ts';

discoverWorkspaceRoot();

// M77 — `--help` / `--version` ga boot REPL. Sebelumnya `--help` tetap
// boot REPL → di CI (stdin bukan TTY) REPL quit → "readline was closed" →
// exit 1, dan job tetap gagal walau test suite-nya hijau.
const argv = process.argv.slice(2);
if (argv.includes('--version') || argv.includes('-v')) {
  const pkg = JSON.parse(
    (await import('node:fs')).readFileSync(new URL('./package.json', import.meta.url), 'utf8')
  );
  console.log(`${pkg.name} v${pkg.version}`);
  process.exit(0);
}
if (argv.includes('--help') || argv.includes('-h')) {
  console.log('K — multi-agent CLI orchestrator');
  console.log('');
  console.log('Pakai:');
  console.log('  kian                 buka REPL interaktif');
  console.log('  kian web             buka UI di browser (127.0.0.1, default port 3080)');
  console.log('  kian mcp             jalanin MCP stdio server (tools buat Claude/Codex/Hermes)');
  console.log('  kian --help         tampil bantuan ini');
  console.log('  kian --version      tampil versi');
  console.log('');
  console.log('Provider tersedia:');
  for (const p of PROVIDER_NAMES) console.log(`  ${p.key.padEnd(12)} ${p.label}`);
  process.exit(0);
}

// Global error handler
process.on('uncaughtException', (err) => {
  console.error('\n[FATAL ERROR] Terjadi kesalahan tidak terduga:', err.message);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('\n[FATAL REJECTION] Terjadi penolakan tidak tertangani:', reason);
  process.exit(1);
});

// Boot KIANNNNN REPL
if (argv[0] === 'web') {
  // M93: `kian web` — local web UI (browser). Server jalan di Termux → akses file penuh.
  const { startWebServer } = await import('./src/web/server.ts');
  let port = process.env.KIAN_WEB_PORT ? Number(process.env.KIAN_WEB_PORT) : 3080;
  const pIdx = argv.indexOf('--port');
  if (pIdx !== -1 && argv[pIdx + 1]) port = Number(argv[pIdx + 1]);
  const handle = await startWebServer({ port });
  console.log(`K' web UI: ${handle.url}`);
  console.log('Buka di Chrome. Ctrl+C buat stop.');
  process.on('SIGINT', () => { handle.close().then(() => process.exit(0)); });
  await new Promise(() => {});
} else {
  startREPL().catch(err => {
    console.error('Boot failed:', err.message);
    process.exit(1);
  });
}
