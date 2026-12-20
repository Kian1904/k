// tests/test-context-window-m96.mjs — M96: context window diambil dari
// provider /models + live context count di bar.
//
// Kontrak:
//  - fetchContextWindow: baca context_window / context_length dari /models
//  - getContextWindow: fallback DEFAULT_CONTEXT_WINDOW kalau ga ketemu
//  - StatusBar: tampilin used/limit token (fmtTokens)
//  - updateCtxIndicator: set ctxUsed + ctxLimit, bukan cuma ctxPercent
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';

const ROOT = path.resolve(import.meta.dirname, '..');

let pass = 0;
let fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra ? ' — ' + extra : ''}`); }
};

const { fetchContextWindow, getContextWindow, DEFAULT_CONTEXT_WINDOW } = await import('../src/core/context-window.ts');
const { StatusBar, fmtTokens } = await import('../src/renderer/StatusBar.tsx');
const { renderToString } = await import('../src/renderer/capture.tsx');

// ── 1. fetchContextWindow dari /models ─────────────────────────────────────
{
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      data: [
        { id: 'm-window', context_window: 131072 },
        { id: 'm-length', context_length: 65536 },
        { id: 'm-none' },
      ],
    }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const base = `http://127.0.0.1:${port}`;
  check('fetchContextWindow: context_window kebaca', (await fetchContextWindow(base, 'k', 'm-window')) === 131072);
  check('fetchContextWindow: context_length fallback', (await fetchContextWindow(base, 'k', 'm-length')) === 65536);
  check('fetchContextWindow: tanpa field → null', (await fetchContextWindow(base, 'k', 'm-none')) === null);
  check('fetchContextWindow: model ga ada → null', (await fetchContextWindow(base, 'k', 'nope')) === null);
  srv.close();
}

// ── 2. getContextWindow fallback ──────────────────────────────────────────
{
  // Provider ga dikenal → fallback default (ga throw).
  const n = await getContextWindow('provider-ngawur-xyz', 'model-ngawur-xyz');
  check('getContextWindow: fallback default', n === DEFAULT_CONTEXT_WINDOW, String(n));
}

// ── 3. fmtTokens + StatusBar live count ──────────────────────────────────
{
  check('fmtTokens: 131072 → 131.1k', fmtTokens(131072) === '131.1k');
  check('fmtTokens: 1048576 → 1.0M', fmtTokens(1048576) === '1.0M');
  check('fmtTokens: 512 → 512', fmtTokens(512) === '512');
  const out = await renderToString(
    React.createElement(StatusBar, {
      state: { model: 'qwen/qwen3.8-27b', ctxPercent: 9, ctxUsed: 12000, ctxLimit: 131072 },
    }),
  );
  check('StatusBar: live count used/limit tampil', out.includes('12.0k/131.1k'), out.slice(0, 300));
  check('StatusBar: persen tetap tampil', out.includes('9%'));
}

// ── 4. updateCtxIndicator pakai getContextWindow + set ctxUsed/ctxLimit ──
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'repl.js'), 'utf8');
  check('repl: updateCtxIndicator import getContextWindow', src.includes("import('./core/context-window.ts')") && src.includes('getContextWindow(p.name, p.model)'));
  check('repl: setState ctxUsed + ctxLimit', src.includes('ctxUsed: used, ctxLimit: limit'));
  check('repl: dipanggil di jalur casual', (src.match(/updateCtxIndicator\(threadId\)/g) || []).length >= 3);
}

// ── 5. katalog: context window diambil untuk groq/nvidia ─────────────────
{
  const cat = fs.readFileSync(path.join(ROOT, 'src', 'core', 'model-catalog.ts'), 'utf8');
  const groqIdx = cat.indexOf('if (isGroq)');
  check('katalog: groq/nvidia parse context_window', cat.includes('context_window ?? m.context_length') && groqIdx > 0);
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
