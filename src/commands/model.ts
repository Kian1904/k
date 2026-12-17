// lib/commands/model.ts - /model command handler

import { PROVIDER_NAMES, getModelPrimary, setModelPrimary, type ProviderNameEntry } from '../providers.ts';
import { print, printList } from '../ui.js';

/**
 * Handle /model command.
 * @param arg - argument setelah /model
 */
export async function handleModel(arg?: string): Promise<void> {
  const providers: ProviderNameEntry[] = PROVIDER_NAMES;
  const current = getModelPrimary();

  if (!arg || arg === 'list') {
    print('model', 'Provider yang ada:');
    printList(providers, current ?? undefined);
    if (current) print('model', `Aktif: ${current}`);
    else print('model', 'pakai model default, you bitch!');
    return;
  }

  const num = parseInt(arg);
  let chosen: ProviderNameEntry | undefined;
  if (!isNaN(num) && num >= 1 && num <= providers.length) {
    chosen = providers[num - 1];
  } else {
    chosen = providers.find(p => p.key === arg.toLowerCase());
  }

  if (!chosen) {
    print('warn', `apa-apaan jir?: "${arg}". ketik /model list untuk lihat daftar.`);
    return;
  }

  setModelPrimary(chosen.key);
  // M80: bar status (Shell + PulseLine) harus ikut — sebelumnya stuck di
  // provider lama karena state shell ga pernah di-update setelah /model.
  try {
    const repl = await import('../repl.js') as { updateModelLabel?: (label: string) => void };
    repl.updateModelLabel?.(chosen.label);
  } catch { /* shell belum aktif / REPL lama */ }
  // M70: persist ke config.yaml biar pilihan kebawa antar sesi (bukan cuma runtime).
  try {
    const { writeRoutingConfig } = await import('../config-store.ts');
    writeRoutingConfig({ primary: chosen.key });
    print('model', `Tersimpan permanen di config.yaml (primary: ${chosen.key})`);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    print('warn', `Gagal simpan ke config.yaml (${message}) — primary cuma runtime.`);
  }
  print('model', `Primary provider diset ke: ${chosen.label}`);
}
