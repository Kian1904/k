// src/core/onboarding.ts — Setup pertama (M79): tanya sync mode sekali.
//
// Trigger: config.local.yaml BELUM ADA (bukan cuma key `sync`-nya) → dianggap
// install baru → tanya. Default jawaban apa pun (Enter/EOF) = LOCAL.
// Onboarding ga boleh pernah bikin boot gagal: kalau stdin bukan TTY (CI,
// pipe), skip total — default local.

import fs from 'node:fs';
import readline from 'node:readline';
import { CONFIG_LOCAL_PATH } from '../config-store.ts';
import {
  readSyncConfig,
  writeSyncConfig,
  type SyncConfig,
} from './memory-sync-config.ts';

export interface OnboardResult {
  asked: boolean;
  config: SyncConfig;
}

/** Ada config.local.yaml? (file = tanda install pernah disetup) */
export function needsOnboarding(configPath = CONFIG_LOCAL_PATH): boolean {
  return !fs.existsSync(configPath);
}

async function ask(question: string, def: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    // Timeout 30 detik → default (biar ga pernah ngegantung boot).
    const t = setTimeout(() => { rl.close(); resolve(def); }, 30_000);
    rl.question(question, (ans) => {
      clearTimeout(t);
      rl.close();
      resolve(ans.trim() || def);
    });
  });
}

/**
 * Jalankan onboarding kalau perlu. Interaktif HANYA di TTY; selain itu
 * langsung default local tanpa nanya (biar CI/pipes ga nyangkut).
 */
export async function runOnboarding(opts: { force?: boolean } = {}): Promise<OnboardResult> {
  const config = readSyncConfig();
  if (!opts.force && !needsOnboarding()) return { asked: false, config };

  const isTTY = process.stdin.isTTY && process.stdout.isTTY;
  if (!isTTY) return { asked: false, config: { ...config, mode: 'local' } };

  console.log('\n⚡ Setup pertama — memory sync (WS-1 "grow with u")\n');
  console.log('  Note agent (.md) bisa evolve di device ini, atau disinkronkan');
  console.log('  ke cloud/server lo buat di-evolve di sana.\n');

  const raw = await ask(
    'Connect to cloud or your server to sync evolve? [local/cloud] (default: local) ',
    'local',
  );
  const mode = raw.toLowerCase() === 'cloud' ? 'cloud' : 'local';
  let remote = '';
  let transport: 'git' | 'http' = 'git';

  if (mode === 'cloud') {
    const t = await ask('Transport? [git/http] (default: git) ', 'git');
    transport = t.toLowerCase() === 'http' ? 'http' : 'git';
    remote = await ask(
      transport === 'git'
        ? 'Git remote URL buat note (private repo disarankan): '
        : 'Base URL server sync (http/https): ',
      '',
    );
    if (!remote) {
      console.log('  (kosong → fallback ke local. Bisa diisi nanti: /setup sync)');
      return { asked: true, config: writeSyncConfig({ mode: 'local' }) };
    }
  }

  const autoRaw = await ask(
    'Evolve pass otomatis setelah task selesai? [y/N] (default: no) ',
    'no',
  );
  const auto = /^(y|yes|ya)/i.test(autoRaw);

  const final = writeSyncConfig({ mode, remote, transport, auto });
  console.log(
    `\n  ✓ Sync mode: ${final.mode}${final.auto ? ' (evolve otomatis aktif)' : ''}` +
    (final.remote ? ` → ${final.remote}` : '') +
    '\n  (ubah nanti: /setup sync)\n',
  );
  return { asked: true, config: final };
}
