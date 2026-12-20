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
  const { loadProviders } = await import('../providers-registry.ts');
  const { buildCatalog } = await import('../core/model-catalog.ts');
  const { getActiveShell } = await import('../core/active-shell.ts');
  const { writeRoutingConfig, readRoutingConfig } = await import('../config-store.ts');
  const { getModelPrimary, PROVIDER_NAMES } = await import('../providers.ts');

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

  const items = catalogs.flatMap((c) =>
    c.models.map((m) => ({
      id: m.id,
      provider: c.provider,
      free: m.free,
      contextLength: m.contextLength,
    })),
  );

  if (items.length === 0) {
    print('warn', 'Ga ada model yang bisa ditampilkan. Cek API key / koneksi provider.');
    return;
  }
  for (const c of catalogs) {
    if (c.liveError) {
      print('warn', `Katalog live ${c.provider} gagal (${c.liveError}) — pakai model tersimpan.`);
    }
  }

  const shell = getActiveShell();
  if (!shell) {
    // Tanpa TUI: daftar teks + instruksi manual.
    print('model', `Total ${items.length} model:`);
    for (const c of catalogs) {
      print('info', `${c.provider}: ${c.models.map((m) => m.id).join(', ')}`);
    }
    print('info', 'Set manual: /model <provider> <model-id>');
    return;
  }

  const currentProvider = getModelPrimary();
  const currentModel = providers.find((p) => p.name === currentProvider)?.model ?? null;

  // Picker: mode DI DALAM TUI yang sama. onSelect/onCancel di-wire lewat
  // callback global yang Shell punya (lihat repl.js startShell).
  const { registerPickerHandler } = await import('../core/picker-handler.ts');
  registerPickerHandler(
    (picked) => {
      const cfg = readRoutingConfig();
      const cascade = cfg?.cascade?.length ? cfg.cascade : [picked.provider];
      const nextCascade = [
        picked.provider,
        ...cascade.filter((c) => c !== picked.provider),
      ];
      writeRoutingConfig({
        primary: picked.provider,
        cascade: nextCascade,
        models: { [picked.provider]: picked.id },
      });
      const label =
        PROVIDER_NAMES.find((p) => p.key === picked.provider)?.label ?? picked.provider;
      shell.api.setState({
        model: `${label} · ${picked.id}`,
        provider: picked.provider,
        currentModel: picked.id,
      });
      shell.api.closePicker();
      print('model', `Model diset: ${picked.id}`);
      print('model', `Provider: ${picked.provider} (primary)`);
    },
    () => {
      shell.api.closePicker();
      print('info', 'Batal — model ga diubah.');
    },
  );

  shell.api.setState({
    providerMeta: Object.fromEntries(
      catalogs.map((c) => [c.provider, { baseUrl: c.baseUrl, hasKey: c.hasKey }]),
    ),
  });
  shell.api.openPicker(items, 'Select Model');
}

export async function handleModel(arg?: string): Promise<void> {
  const providers: ProviderNameEntry[] = PROVIDER_NAMES;
  const current = getModelPrimary();

  if (!arg || arg === 'pick' || arg === 'choose') {
    // Default sekarang: langsung buka picker interaktif (katalog lengkap).
    await pickModelInteractively();
    return;
  }

  if (arg === 'list') {
    // Daftar teks biasa — tampilkan model id yang lagi dipakai tiap provider.
    let modelById: Record<string, string> = {};
    try {
      const { loadProviders } = await import('../providers-registry.ts');
      for (const p of loadProviders()) modelById[p.name] = p.model;
    } catch { /* registry ga siap */ }
    print('model', 'Provider yang ada:');
    printList(
      providers.map((p) => ({
        ...p,
        label: modelById[p.key] ? `${p.label} · ${modelById[p.key]}` : p.label,
      })),
      current ?? undefined,
    );
    if (current) print('model', `Aktif: ${current}`);
    print('info', 'Pilih model: /model   (mode interaktif) · atau /model <provider> <model-id>');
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
  // M80l: label harus include model id — label doang ("GROQ (groq)") bikin
  // bar keliatan belum ke-update padahal provider udah ganti.
  try {
    const { loadProviders } = await import('../providers-registry.ts');
    const modelId = loadProviders().find((p) => p.name === chosen.key)?.model ?? '';
    const fullLabel = modelId ? `${chosen.label} · ${modelId}` : chosen.label;
    const repl = await import('../repl.js') as { updateModelLabel?: (label: string) => void };
    repl.updateModelLabel?.(fullLabel);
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
