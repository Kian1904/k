// src/run-casual.js — Handler percakapan santai (casual reply)

import { askWithFallback, fallbackState } from './providers.ts';
import { getStreamSink, hasUiSink, printAssistantReply, printBlock, blank, actionIndicator } from './ui.js';
import { readEnv } from './env.js';

// Mode streaming: set K_STREAM=0 buat matiin (fallback ke print sekali).
const STREAM_ENABLED = readEnv('STREAM') !== '0';

/**
 * Jalankan chat casual (santai) tanpa ReAct loop
 * @param {string} instruction
 * @param {Array} history
 * @param {Object} stats
 * @param {Function} trackProvider
 * @param {Function} trackAction
 * @returns {Promise<string>}
 */
// M81 — batas konteks casual: tiap pesan dipotong, total dibatasi. Sebelumnya
// history (10 pesan) dikirim mentah — kalau isinya panjang, prompt ikut bengkak.
const CASUAL_HISTORY_PER_MSG = 600;
const CASUAL_HISTORY_MAX = 4000;
// M110: auto-compact — kalau >30 pesan di history, compact jadi ringkasan
// biar context window gak meledak. Threshold char juga.
const CASUAL_COMPACT_THRESHOLD = 30;    // jumlah pesan trigger compact
const CASUAL_COMPACT_CHAR = 15000;      // total chars trigger compact

/** Ringkas history buat prompt casual. Diekspor buat test. */
export function buildCasualHistoryText(history = []) {
  if (!Array.isArray(history) || history.length === 0) return '';
  const lines = [];
  let total = 0;

  // M110: auto-compact — kalau history terlalu panjang, ringkas jadi
  // 1 baris per pesan lama, detail per pesan baru.
  const compact = history.length > CASUAL_COMPACT_THRESHOLD || history.reduce((a, h) => a + String(h?.content ?? '').length, 0) > CASUAL_COMPACT_CHAR;
  const keepRecent = compact ? 10 : history.length; // compact: detail 10 terbaru
  const cut = Math.max(0, history.length - keepRecent);
  const old = history.slice(0, cut);
  const recent = history.slice(cut);

  // Bagian lama: ringkas 1 baris
  if (old.length > 0) {
    const summary = old.map(h => {
      const role = h?.role ?? '?';
      const text = String(h?.content ?? '').replace(/\s+/g, ' ').trim();
      const short = text.length > 120 ? text.slice(0, 119) + '…' : text;
      return `${role}: ${short}`;
    });
    const block = `[Ringkasan ${old.length} pesan sebelumnya]`;
    const header = lines.push(block);
    for (const s of summary) {
      if (total + s.length + 1 > CASUAL_HISTORY_MAX) { break; }
      lines.push(s);
      total += s.length + 1;
    }
    lines.push('[/Ringkasan]');
  }

  // Bagian baru: detail penuh — prioritaskan TERBARU
  for (let i = recent.length - 1; i >= 0; i--) {
    const h = recent[i];
    const s = String(h?.content ?? '').replace(/\s+/g, ' ').trim();
    const short = s.length > CASUAL_HISTORY_PER_MSG ? s.slice(0, CASUAL_HISTORY_PER_MSG - 1) + '…' : s;
    const line = `${h?.role ?? '?'}: ${short}`;
    if (total + line.length + 1 > CASUAL_HISTORY_MAX) break;
    lines.unshift(line);
    total += line.length + 1;
  }

  if (lines.length === 0) return '';
  const label = compact ? ' (ringkasan + detail 10 pesan terbaru)' : '';
  return `Context percakapan sebelumnya${label}:\n` + lines.join('\n') + '\n\n';
}

/**
 * M105: pola fakta personal yang user sebut di chat casual ("panggil aku Kian",
 * "nama aku Kian"). Sebelumnya cuma task path yang punya ACTION: remember —
 * fakta di chat casual ilang begitu aja.
 */
const PERSONAL_FACT_PATTERNS = [
  { re: /(?:nama(?:ku| aku| saya)|aku bernama|saya bernama)\s*(?:adalah|itu|=|:)?\s*([A-Za-z][A-Za-z0-9_.-]{1,24})/i, key: 'nama' },
  { re: /(?:panggil(?: aku| saya| gw)?)\s+([A-Za-z][A-Za-z0-9_.-]{1,24})/i, key: 'nama' },
];

/** Ekstrak fakta personal dari pesan user. Diekspor buat test. */
export function extractPersonalFacts(text) {
  const s = String(text ?? '');
  const out = [];
  for (const { re, key } of PERSONAL_FACT_PATTERNS) {
    const m = s.match(re);
    if (!m || !m[1]) continue;
    const raw = m[1].replace(/[.-]+$/, '');
    if (!raw) continue;
    const value = raw.charAt(0).toUpperCase() + raw.slice(1);
    if (!out.some((f) => f.key === key && f.value.toLowerCase() === value.toLowerCase())) {
      out.push({ key, value });
    }
  }
  return out;
}

export async function runCasual(instruction, history = [], stats, trackProvider, trackAction) {
  const historyText = buildCasualHistoryText(history);
  // M99: casual juga dapet memory relevan (limit 2, biar ga bengkak).
  let memoryText = '';
  try {
    const { loadTaskMemory } = await import('./core/task-memory.ts');
    const items = await loadTaskMemory(instruction, { limit: 2, noteLimit: 2 });
    if (items.length > 0) {
      memoryText = '\n\nMemory relevan:\n' + items.map(m => `- [${m.key}]: ${m.value}`).join('\n');
    }
  } catch { /* best-effort */ }

  // M106: profil user (nama dll) selalu di-inject — "hai, siapa aku?" ga punya
  // kata kunci yang cocok buat retrieval TF-IDF, jadi tanpa ini nama user ga
  // kebaca walau udah tersimpan di memory.
  let profileText = '';
  try {
    const { loadProfileMemory } = await import('./core/task-memory.ts');
    const prof = await loadProfileMemory();
    if (prof.length > 0) {
      profileText = '\n\nProfil user (ingat ini):\n' + prof.map(m => `- [${m.key}]: ${m.value}`).join('\n');
    }
  } catch { /* best-effort */ }

  // M104: identitas + waktu + daftar command. Sebelumnya prompt casual generik
  // → model kenalan pakai nama modelnya sendiri ("Aku Solar Mini4.5") dan ga
  // tau command yang ada di CLI.
  let timeText = '';
  try {
    timeText = new Date().toLocaleString('id-ID', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch { timeText = new Date().toISOString(); }

  // M110: profil GitHub (username + repo terakhir dari gh CLI) — biar
  // "akun github ku apa?" / "repo terakhirku apa?" dijawab dari data, bukan
  // "gak punya akses".
  let githubText = '';
  try {
    const { ghProfileContext } = await import('./core/gh.ts');
    const ghCtx = ghProfileContext();
    if (ghCtx) {
      githubText = '\n\n' + ghCtx + '\nKalau user tanya soal akun/repo GitHub-nya, jawab dari data di atas (jangan bilang tidak punya akses).';
    }
  } catch { /* best-effort */ }

  const CASUAL_SYSTEM = `Kamu KIAN — agent CLI buatan Kian yang jalan di Termux. Kalau ditanya "kamu siapa", jawab KIAN (jangan sebut nama model).
Waktu sekarang: ${timeText} — pakai ini kalau ditanya jam/tanggal.
Command CLI yang tersedia: /help /model /memory /task /tools /plugin /usage /mcp /auth /agent /mode /status /route /plan /squad /clear /history /save /load /reset /setup.
Jawab dengan santai dan langsung — tidak perlu format khusus, tidak perlu list kecuali memang relevan. Gunakan bahasa yang sama dengan user.${profileText}${githubText}${historyText ? `\n\n${historyText}` : ''}${memoryText}`;

  try {
    let reply;
    blank();

    if (STREAM_ENABLED) {
      // Streaming: teks muncul kata-per-kata. `thinking` dibuang real-time —
      // kita tahan sampai ketemu penanda akhir think, sisanya baru dicetak.
      let started = false;   // sudah lewat blok thinking?
      let raw = '';          // akumulasi buat deteksi tag thinking
      // M110: stream recovery — kalau provider mati di tengah, simpan partial
      // yang udah keluar, jangan lempar error yang bikin reply ilang total.
      let streamError = null;

      // M80h: streaming reply harus lewat stream sink (bukan stdout mentah —
      // stdout mentah ketimpa frame Ink di mode TUI).
      const flush = (text) => {
        if (!text) return;
        const sink = getStreamSink();
        if (sink) { sink(text); return; }
        process.stdout.write(text);
      };

      try {
        reply = await askWithFallback(CASUAL_SYSTEM, instruction, {
          onToken: (t) => {
            raw += t;
            if (started) { flush(t); return; }

            // Belum lewat thinking: cek apakah sudah ada '</think>'.
            const closeIdx = raw.search(/<\/think>/i);
            if (closeIdx !== -1) {
              started = true;
              const after = raw.slice(closeIdx + '</think>'.length).replace(/^\s+/, '');
              if (after) flush(after);
              return;
            }
            // Kalau >600 char dan gak pernah ada tag thinking, anggap gak ada
            // blok thinking — langsung cetak semuanya (hindari output nyangkut).
            if (raw.length > 600 && !/ thinking/i.test(raw)) {
              started = true;
              flush(raw);
            }
          },
        });
      } catch (err) {
        streamError = err;
        // Partial content yang sudah keluar tetap dipakai.
        if (!raw || !raw.trim()) throw err;
      }

      // Sisa yang belum tercetak (kalau model gak pernah nulis </think>)
      if (!started) {
        const cleaned = raw.replace(/<think[\s\S]*?<\/think>/gi, '').trim();
        flush(cleaned);
      }
      // newline penutup stream
      if (!getStreamSink()) process.stdout.write('\n');

      // M110: kalau stream gagal di tengah tapi ada partial, beri tanda.
      if (streamError) {
        reply = raw.replace(/<think[\s\S]*?<\/think>/gi, '').trim()
          + '\n\n[Stream terputus di tengah — jawaban di atas parsial.]';
        if (!getStreamSink()) printAssistantReply('\n[Stream terputus di tengah — jawaban parsial disimpan.]');
      }
    } else {
      reply = await askWithFallback(CASUAL_SYSTEM, instruction);
      printAssistantReply(reply.replace(/<think[\s\S]*?<\/think>/gi, '').trim());
    }

    // M105: fakta personal ("panggil aku Kian") disimpan ke memory. Sebelumnya
    // cuma task path yang punya ACTION: remember, jadi nama user ilang di chat.
    try {
      const facts = extractPersonalFacts(instruction);
      if (facts.length) {
        const { executeRemember } = await import('./core/execution/memory.ts');
        for (const f of facts) executeRemember(f.key, f.value, 'dari chat casual');
      }
    } catch { /* best-effort */ }

    blank();

    if (trackProvider) trackProvider(fallbackState.lastProvider);
    if (trackAction) trackAction('casual');

    return reply; // Return the reply so it can be added to session history
  } catch (err) {
    throw new Error(`Gagal casual: ${err.message}`);
  }
}
