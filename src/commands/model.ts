// lib/commands/model.ts - /model command handler

import { PROVIDER_NAMES, getModelPrimary, setModelPrimary, type ProviderNameEntry } from '../providers.ts';
import type { ModelEntry } from '../core/model-catalog.ts';

interface ModelEntryChoice {
  provider: string;
  id: string;
}
import { print, printList } from '../ui.js';

/**
 * Handle /model command.
 * @param arg - argument setelah /model
 */
/**
 * M80i — picker model interaktif. Ambil katalog lengkap (live + konfigurasi
 * user), tampilkan di Ink, simpan pilihan ke config.local.yaml, lalu balik.
 */
async function pickModelInteractively(): Promise<void> {
  const isTTY = Boolean(process.stdout.isTTY);
  if (!isTTY) {
    print('warn', 'Mode interaktif butuh TTY. Di non-TTY, pakai: /model <provider> lalu set model manual.');
    return;
  }

  const { loadProviders } = await import('../providers-registry.ts');
  const { buildCatalog } = await import('../core/model-catalog.ts');
  const { writeRoutingConfig, readRoutingConfig } = await import('../config-store.ts');
  const { getModelPrimary } = await import('../providers.ts');

  const providers = loadProviders();
  print('info', 'Mengambil daftar model…');
  const catalogs = await buildCatalog(
    providers.map((p) => ({
      name: p.name,
      baseUrl: p.baseUrl,
      apiKey: p.apiKey,
      model: p.model,
      active: p.active,
    })),
  );

  const total = catalogs.reduce((n, c) => n + c.models.length, 0);
  if (total === 0) {
    print('warn', 'Ga ada model yang bisa ditampilkan. Cek API key / koneksi provider.');
    return;
  }
  for (const c of catalogs) {
    if (c.liveError) print('warn', `Katalog live ${c.provider} gagal (${c.liveError}) — pakai model tersimpan.`);
  }

  // Jalankan picker di Ink instance terpisah.
  const React = (await import('react')).default;
  const { render } = await import('ink');
  const { ModelPicker } = await import('../renderer/ModelPicker.tsx');

  const currentProvider = getModelPrimary();
  const currentModel = providers.find((p) => p.name === currentProvider)?.model ?? null;

  const chosen = await new Promise<ModelEntryChoice | null>((resolve) => {
    const inst = render(
      React.createElement(ModelPicker, {
        catalogs,
        currentProvider,
        currentModel,
        onSelect: (m: ModelEntry) => {
          resolve({ provider: m.provider, id: m.id });
          inst.unmount();
        },
        onCancel: () => {
          resolve(null);
          inst.unmount();
        },
      }),
      { exitOnCtrlC: false },
    );
  });

  if (!chosen) {
    print('info', 'Batal — model ga diubah.');
    return;
  }

  // Simpan: primary provider + model per provider.
  const cfg = readRoutingConfig();
  const cascade = cfg?.cascade?.length ? cfg.cascade : [chosen.provider];
  const nextCascade = [chosen.provider, ...cascade.filter((c) => c !== chosen.provider)];
  writeRoutingConfig({
    primary: chosen.provider,
    cascade: nextCascade,
    models: { [chosen.provider]: chosen.id },
  });

  print('model', `Model diset: ${chosen.id}`);
  print('model', `Provider: ${chosen.provider} (primary)`);
  print('info', 'Tersimpan permanen di config.local.yaml.');

  // Update bar status kalau shell jalan.
  try {
    const repl = (await import('../repl.js')) as { updateModelLabel?: (l: string) => void };
    const { PROVIDER_NAMES } = await import('../providers.ts');
    const label = PROVIDER_NAMES.find((p) => p.key === chosen.provider)?.label ?? chosen.provider;
    repl.updateModelLabel?.(`${label} · ${chosen.id}`);
  } catch { /* shell belum aktif */ }
}

export async function handleModel(arg?: string): Promise<void> {
  const providers: ProviderNameEntry[] = PROVIDER_NAMES;
  const current = getModelPrimary();

  if (!arg || arg === 'list') {
    print('model', 'Provider yang ada:');
    printList(providers, current ?? undefined);
    if (current) print('model', `Aktif: ${current}`);
    else print('model', 'pakai model default, you bitch!');
    print('info', 'Pilih model: /model pick   (mode interaktif, semua model yang lo punya)');
    return;
  }

  // M80i — mode interaktif: pilih model dari KATALOG LENGKAP (bukan cuma
  // daftar provider). Picker jalan di Ink instance sendiri; setelah selesai
  // user balik ke layar utama.
  if (arg === 'pick' || arg === 'choose') {
    await pickModelInteractively();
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
