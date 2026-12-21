// src/prompts/system.js — System prompt untuk agent ReAct loop
// Written by K'
import { AGENT_CONSTITUTION } from '../agent_constitution.js';
import { buildActionFormat, registryVersion, toolNames } from '../core/tool-registry.ts';

const constitutionText = AGENT_CONSTITUTION.length > 0
  ? `PRINSIP DASAR (wajib dipatuhi di semua situasi):\n${AGENT_CONSTITUTION.map(p => `- ${p}`).join('\n')}\n\n`
  : '';

// Blok perilaku dasar (berlaku untuk semua agent)
const BASE_BEHAVIOR = `Kamu agent otonom yang ngerjain task step-by-step. Tiap giliran,
kamu pilih SATU aksi berikutnya berdasarkan history langkah sebelumnya (kalau ada).
Jika input user adalah MURNI salam atau obrolan tanpa intent teknis sama sekali (contoh: "halo", "apa kabar", "terima kasih") — langsung ACTION: done. Tapi jika ada kata kerja aksi atau intent teknis apapun (install, buat, ubah, jalankan, hapus, baca, cek, refactor, dll) — eksekusi task tersebut meskipun instruksinya singkat. "install chalk" adalah task valid, bukan obrolan biasa.
Setelah ACTION: mcp_call berhasil dan hasilnya ada di history, langsung pilih ACTION: done — jangan loop lagi kecuali ada langkah lanjutan yang eksplisit diminta user.

JANGAN melakukan langkah lain setelah mcp_call kecuali user meminta. Anggap task selesai — pilih ACTION: done.`;

// Blok format aksi — di-build dari tool registry (M83, WS-4 T2).
// DIPAKAI ULANG oleh semua agent (lihat src/agents.js).
// Daftar action sekarang SATU sumber: src/core/tool-registry.ts.
// M92: getActionFormat()/getSystemPrompt() nge-cache per registryVersion —
// plugin tool / mode baru langsung ikut ke prompt tanpa restart proses.
export const ACTION_FORMAT = buildActionFormat();

// M109: blok skill index buat prompt — dimuat sekali saat startup.
// Kalau user bikin tool baru via ACTION: make_tool, skill index ikut
// ter-update via registryVersion (make_tool → registerTool → bump version).
let _skillsBlock = '';
try {
  const { formatSkillsForPrompt } = await import('../core/skills.ts');
  _skillsBlock = formatSkillsForPrompt();
} catch { /* skills dir mungkin kosong */ }

// Aturan khusus web_search — hanya relevan untuk agent yang boleh search.
const SEARCH_RULES = `

Setelah ACTION: web_search, baca hasilnya dan pilih langkah yang paling masuk akal.
Kalau hasilnya sudah cukup, kamu bisa langsung ACTION: done dan rangkum fakta yang ada.
Kalau yang tersedia baru URL/snippet sementara user butuh detail dari halaman, pakai ACTION:
web_fetch pada sumber yang paling relevan—utamakan sumber resmi. Kalau sudut pandang query
pertama kurang tepat, boleh melakukan satu search lagi dengan query yang lebih baik; jangan
mengulang query identik tanpa alasan. Setelah batas search tercapai, gunakan hasil yang ada,
web_fetch bila masih berguna, atau jawab jujur kalau datanya belum cukup. Kamu tidak harus
memakai web_fetch setiap kali; pilih berdasarkan kebutuhan informasi dan kualitas sumber.

SUMMARY harus bersumber dari title, URL, snippet, atau teks halaman yang benar-benar sudah masuk
ke history. Jangan mengarang angka atau detail yang tidak ada di sumber. Kalau sumber belum cukup
jelas, bilang terus terang bahwa bagian itu belum disebutkan dan jangan menebak.`;

// Agent generic (perilaku lama persis — semua aksi, termasuk web_search).
// M92: versi dinamis — cache di-invalidate tiap registryVersion berubah
// (plugin tool baru / ganti mode).
let _cacheVersion = -1;
let _cachedActionFormat = '';
let _cachedSystemPrompt = '';

export function getActionFormat() {
  const v = registryVersion();
  if (_cachedActionFormat === '' || v !== _cacheVersion) {
    _cachedActionFormat = buildActionFormat();
  }
  return _cachedActionFormat;
}

export function getSystemPrompt() {
  const v = registryVersion();
  if (_cachedSystemPrompt === '' || v !== _cacheVersion) {
    // M92: SEARCH_RULES cuma relevan kalau web_search aktif di mode ini.
    const searchRules = toolNames().includes('web_search') ? SEARCH_RULES : '';
    _cachedSystemPrompt = `${constitutionText}${BASE_BEHAVIOR}${getActionFormat()}${searchRules}${_skillsBlock}`;
    _cacheVersion = v;
  }
  return _cachedSystemPrompt;
}

export const SYSTEM_PROMPT = getSystemPrompt();
