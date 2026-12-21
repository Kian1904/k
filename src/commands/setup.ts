// src/commands/setup.ts — /setup (M79): konfigurasi sync hybrid local/cloud.
//
// /setup                → tampilkan config sync sekarang
// /setup sync local     → kembali ke local (default)
// /setup sync cloud <remote> [git|http]  → arahkan ke cloud/server
// /setup sync auto on|off → evolve pass otomatis setelah task selesai
// /setup wizard         → jalankan onboarding lagi (interaktif)

import { print } from '../ui.js';
import {
  readSyncConfig,
  writeSyncConfig,
  validateSyncConfig,
  SYNC_DEFAULTS,
} from '../core/memory-sync-config.ts';
import { runOnboarding } from '../core/onboarding.ts';
import { isGitRepo, getRepoInfo } from '../core/git-context.ts';


export async function handleSetup(arg?: string): Promise<void> {
  const parts = (arg ?? '').split(/\s+/).filter(Boolean);
  const sub = parts[0] ?? '';

  if (sub === '' || sub === 'status') {
    const cfg = readSyncConfig();
    print('model', 'Sync config (config.local.yaml → key `sync`):');
    print('info', `  mode:      ${cfg.mode}${cfg.mode === SYNC_DEFAULTS.mode ? '  (default)' : ''}`);
    print('info', `  remote:    ${cfg.remote || '-'}`);
    print('info', `  transport: ${cfg.transport}`);
    print('info', `  branch:    ${cfg.branch}`);
    print('info', `  auto:      ${cfg.auto ? 'ya (evolve otomatis setelah task)' : 'tidak'}`);
    print('info', `  interval:  ${cfg.intervalMin} menit (auto-sync push+pull berkala; 0 = mati)`);
    print('info', '');
    print('info', 'Perintah:');
    print('info', '  /setup sync local');
    print('info', '  /setup sync cloud <remote-url> [git|http]');
    print('info', '  /setup sync auto on|off');
    print('info', '  /setup sync interval <menit>   (auto-sync push+pull berkala; 0 = mati)');
    print('info', '  /setup wizard   (onboarding interaktif lagi)');
    print('info', '  /setup github   login device flow + config git credential');
    print('info', '  /setup vercel   login Vercel via device flow (deploy, logs)');
    print('info', '  /memory push | pull | syncall');
    return;
  }

  if (sub === 'wizard') {
    const r = await runOnboarding({ force: true });
    if (!r.asked) {
      print('info', 'Wizard butuh TTY interaktif (stdin/stdout terminal beneran).');
    }
    return;
  }

  if (sub === 'github') {
    // /setup github — login device flow + credential helper
    const { execFileSync } = await import('node:child_process');
    const root = getRepoInfo()?.remote ? process.cwd() : undefined;
    const hasGh = (() => {
      try {
        // M110 fix: stdio:'ignore' bikin hasilnya null → .includes() throw →
        // selalu dianggap gh tidak terinstall. Pakai pipe utk stdout.
        return execFileSync('gh', ['--version'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).includes('gh');
      } catch { return false; }
    })();

    if (hasGh) {
      // Cek sudah login atau belum (gh auth status → exit 0 kalau login)
      let loggedIn = false;
      try {
        execFileSync('gh', ['auth', 'status'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
        loggedIn = true;
      } catch { loggedIn = false; }
      if (loggedIn) {
        print('info', 'GitHub CLI terinstall dan sudah login.');
        print('info', 'Tes: git push origin HEAD');
      } else {
        print('info', 'Jalankan `gh auth login --web` di terminal lo:');
        print('info', '  1. Kode device akan muncul di sini');
        print('info', '  2. Buka https://github.com/login/device');
        print('info', '  3. Masukin kode, login GitHub, selesai');
        print('warn', 'Stdin mungkin ga bisa interaktif di sini. Buka terminal baru:');
        print('info', '  $ gh auth login --web');
        // M110 fix: jangan spawn gh auth login kalau bukan TTY — dia nunggu
        // device flow sampai 120 dtk dan bikin REPL macet.
        if (!globalThis.process.stdin.isTTY) {
          print('info', 'Mode non-interaktif — login harus dijalankan manual di terminal.');
        } else {
          try {
            execFileSync('gh', ['auth', 'login', '--web'], { stdio: 'inherit', timeout: 120_000 });
            print('model', 'GitHub login berhasil!');
          } catch (err) {
            print('warn', `Ga bisa jalanin gh auth di sini (${(err as Error).message}).`);
            print('info', 'Buka terminal manual dan jalan: gh auth login --web');
            print('info', 'Terus: git config --global credential.helper store');
          }
        }
      }
    } else {
      print('info', 'gh (GitHub CLI) gak terinstall. Alternatif:');
      print('info', '  1. Install gh: pkg install gh (Termux) / brew install gh (macOS)');
      print('info', '  2. Atau PAT manual:');
      print('info', '     git config --global credential.helper store');
      print('info', '     git push origin <branch>   (masukin username + PAT sekali)');
    }

    // Git credential helper
    try {
      execFileSync('git', ['config', '--global', 'credential.helper', 'store'], { timeout: 5000, stdio: 'ignore' });
      print('info', 'Git credential helper diset ke "store".');
    } catch { /* mungkin udah ada */ }

    print('info', 'Tes: git push origin HEAD');
    return;
  }

  if (sub === 'vercel') {
    // /setup vercel — login Vercel via device flow, simpan token
    const { execFileSync } = await import('node:child_process');
    const hasVercel = (() => {
      try {
        const out = execFileSync('npx', ['vercel', '--version'], { encoding: 'utf8', timeout: 15000, stdio: 'pipe' });
        return out.includes('Vercel CLI');
      } catch { return false; }
    })();

    if (!hasVercel) {
      print('warn', 'Vercel CLI belum terinstall. Install dulu: npm i -g vercel');
      print('info', 'Terus: npx vercel login --mcp');
      return;
    }

    print('info', 'Login Vercel via device flow:');
    print('info', '  1. Kode device akan muncul');
    print('info', '  2. Buka https://vercel.com/login/cli');
    print('info', '  3. Masukin kode, login browser, selesai');
    print('warn', 'Stdin mungkin ga bisa interaktif. Buka terminal baru:');
    print('info', '  $ npx vercel login --mcp');
    print('info', '');
    print('info', 'Selesai, Vercel MCP siap dipake via /connect catalog add vercel');
    return;
  }

  if (sub !== 'sync') {
    print('warn', `Subcommand ga dikenal: "${sub}". Pakai: /setup sync … | /setup github | /setup vercel | /setup wizard`);
    return;
  }

  const action = parts[1] ?? '';
  if (action === 'local') {
    writeSyncConfig({ mode: 'local', remote: '' });
    print('model', 'Sync mode: LOCAL (evolve di device ini, nol biaya).');
    return;
  }

  if (action === 'cloud') {
    const remote = parts[2];
    if (!remote) {
      print('warn', 'Pakai: /setup sync cloud <remote-url> [git|http]');
      return;
    }
    const transport = parts[3] === 'http' ? 'http' : 'git';
    const cfg = writeSyncConfig({ mode: 'cloud', remote, transport });
    const err = validateSyncConfig(cfg);
    if (err) {
      print('warn', `Config ga valid: ${err}`);
      writeSyncConfig({ mode: 'local', remote: '' }); // fallback aman
      print('info', 'Fallback ke LOCAL.');
      return;
    }
    print('model', `Sync mode: CLOUD → ${remote} (${transport}, branch ${cfg.branch})`);
    print('info', 'Cek: /memory syncall (push + pull). Cloud evolve jalan di server lo.');
    return;
  }

  if (action === 'auto') {
    const on = parts[2];
    if (on !== 'on' && on !== 'off') {
      print('warn', 'Pakai: /setup sync auto on|off');
      return;
    }
    writeSyncConfig({ auto: on === 'on' });
    print('model', `Evolve otomatis setelah task selesai: ${on === 'on' ? 'AKTIF' : 'MATI'}`);
    return;
  }

  // M87 — auto-sync berkala (push + pull tiap N menit, cuma mode cloud).
  if (action === 'interval') {
    const raw = parts[2];
    const n = Number(raw);
    if (raw === undefined || !Number.isFinite(n) || n < 0) {
      print('warn', 'Pakai: /setup sync interval <menit> (0 = mati)');
      return;
    }
    const mins = Math.floor(n);
    writeSyncConfig({ intervalMin: mins });
    const cfg = readSyncConfig();
    if (mins > 0 && cfg.mode !== 'cloud') {
      print('warn', `Interval ${mins} menit diset, tapi mode masih local — auto-sync cuma jalan di mode cloud.`);
      print('info', 'Pakai: /setup sync cloud <remote-url> [git|http]');
      return;
    }
    print('model', mins > 0
      ? `Auto-sync memory: tiap ${mins} menit (push + pull, saat idle).`
      : 'Auto-sync memory: MATI.');
    return;
  }

  print('warn', 'Pakai: /setup sync local | cloud <url> [git|http] | auto on|off | interval <menit>');
}
