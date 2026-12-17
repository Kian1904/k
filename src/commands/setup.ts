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
    print('info', '');
    print('info', 'Perintah:');
    print('info', '  /setup sync local');
    print('info', '  /setup sync cloud <remote-url> [git|http]');
    print('info', '  /setup sync auto on|off');
    print('info', '  /setup wizard   (onboarding interaktif lagi)');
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

  if (sub !== 'sync') {
    print('warn', `Subcommand ga dikenal: "${sub}". Pakai: /setup sync … | /setup wizard`);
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

  print('warn', 'Pakai: /setup sync local | cloud <url> [git|http] | auto on|off');
}
