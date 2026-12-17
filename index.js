import 'dotenv/config';
import { discoverWorkspaceRoot } from './src/core/workspace.js';
import { startREPL } from './src/repl.js';
import { PROVIDER_NAMES } from './src/providers.ts';

discoverWorkspaceRoot();

// M77 — `--help` / `--version` ga boot REPL. Sebelumnya `--help` tetap
// boot REPL → di CI (stdin bukan TTY) REPL quit → "readline was closed" →
// exit 1, dan job失败了 walau test suite-nya hijau.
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
startREPL().catch(err => {
  console.error('Boot failed:', err.message);
  process.exit(1);
});
