// src/commands/auth.ts — Kelola provider AI via CLI (/auth)

import { addProvider, removeProvider, setPrimary, updateApiKey, loadProviders } from '../providers-registry.ts';
import { print, printBlock, blank } from '../ui.js';

/**
 * Mask API key untuk display (hanya tampilkan 4 karakter terakhir)
 */
function maskKey(key: string): string {
  if (!key || key.length <= 4) return '****';
  return 'sk-...' + key.slice(-4);
}

/**
 * Handle /auth command.
 *
 * @param arg - argumen setelah "/auth"
 * @param _ask - disimpan untuk kompatibilitas pemanggil (repl.ts mengirimnya),
 *               tapi TIDAK dipakai di handler ini. Dulu parameter ini juga
 *               tidak dipakai di versi JS — dipertahankan supaya signature
 *               pemanggil tidak perlu diubah di luar cakupan migrasi.
 */
export async function handleAuth(arg?: string, _ask?: unknown): Promise<void> {
  const trimmed = (arg || '').trim();

  // /auth (tanpa argumen) — list providers
  if (!trimmed) {
    const providers = loadProviders();

    print('info', 'Provider terdaftar:');
    blank();

    providers.forEach((p, idx) => {
      const isPrimary = idx === 0;
      const marker = isPrimary ? ' ★ PRIMARY' : '';
      printBlock(
        `${idx + 1}. ${p.name.toUpperCase()}${marker}\n` +
        `   URL: ${p.baseUrl}\n` +
        `   Model: ${p.model}\n` +
        `   API Key: ${maskKey(p.apiKey)}\n` +
        `   Active: ${p.active ? 'Ya' : 'Tidak'}`,
        2
      );
    });

    blank();
    print('info', 'Gunakan /auth add|remove|use|key untuk mengelola provider.');
    return;
  }

  // /auth add <nama> <baseUrl> <apiKey> [model]
  if (trimmed.startsWith('add ')) {
    const parts = trimmed.slice(4).trim().split(/\s+/);
    if (parts.length < 3) {
      print('error', 'Format: /auth add <nama> <baseUrl> <apiKey> [model]');
      print('info', 'Contoh: /auth add deepinfra https://api.deepinfra.com/v1 sk-abc123 meta-llama/Llama-3.3-70B');
      return;
    }

    const [name, baseUrl, apiKey, ...modelParts] = parts;
    const model = modelParts.join(' ') || 'qwen/qwen3-coder-plus';

    try {
      addProvider({ name, baseUrl, apiKey, model, active: true });
      print('ok', `Provider "${name}" berhasil ditambahkan.`);
    } catch (err) {
      print('error', `Gagal menambahkan provider: ${(err as Error).message}`);
    }
    return;
  }

  // /auth remove <nama>
  if (trimmed.startsWith('remove ')) {
    const name = trimmed.slice(7).trim();
    if (!name) {
      print('error', 'Format: /auth remove <nama>');
      print('info', 'Contoh: /auth remove groq');
      return;
    }

    try {
      removeProvider(name);
      print('ok', `Provider "${name}" berhasil dihapus.`);
    } catch (err) {
      print('error', `Gagal menghapus provider: ${(err as Error).message}`);
    }
    return;
  }

  // /auth use <nama>
  if (trimmed.startsWith('use ')) {
    const name = trimmed.slice(4).trim();
    if (!name) {
      print('error', 'Format: /auth use <nama>');
      print('info', 'Contoh: /auth use gemini');
      return;
    }

    try {
      setPrimary(name);
      print('ok', `Provider "${name}" sekarang adalah PRIMARY (pertama di cascade).`);
    } catch (err) {
      print('error', `Gagal set primary: ${(err as Error).message}`);
    }
    return;
  }

  // /auth key <nama> <apiKey_baru>
  if (trimmed.startsWith('key ')) {
    const parts = trimmed.slice(4).trim().split(/\s+/);
    if (parts.length < 2) {
      print('error', 'Format: /auth key <nama> <apiKey_baru>');
      return;
    }

    const [name, ...keyParts] = parts;
    const newKey = keyParts.join(' ');

    try {
      updateApiKey(name, newKey);
      print('ok', `API key untuk "${name}" berhasil diperbarui.`);
    } catch (err) {
      print('error', `Gagal update API key: ${(err as Error).message}`);
    }
    return;
  }

  // Unknown /auth subcommand
  const knownSubs = ['add', 'remove', 'use', 'key'];
  if (knownSubs.includes(trimmed)) {
    print('warn', `Subcommand "${trimmed}" butuh argumen tambahan.`);
    print('info', `Format: /auth ${trimmed} <argumen>`);
  } else {
    print('warn', `Subcommand tidak dikenal: "${trimmed}"`);
    print('info', 'Subcommand yang tersedia: add, remove, use, key');
  }
}
