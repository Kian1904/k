// tests/test-gate-recovery-m107.mjs — M107: kegagalan yang udah terpulihkan
// (ada aksi verified setelahnya dengan target/action sama) ga nge-block done.
//
// Kejadian nyata: "buat hello.py lalu jalankan" → write sukses, model coba
// write lagi (file udah ada → gagal), lalu read + bash sukses. Gate lama
// nolak "done" selamanya ("aksi write belum terverifikasi: target sudah ada").
import { evaluateCompletion } from '../src/core/completion-gate.ts';
import { verifyCompletion } from '../src/verifier.ts';

let pass = 0;
let fail = 0;
const check = (label, cond) => cond ? (pass++, console.log(`  PASS ${label}`)) : (fail++, console.log(`  FAIL ${label}`));

const base = {
  history: [{ action: 'edit', verified: true }],
  contract: { acceptance: [{ id: 'a', text: 'file', source: 'baseline' }] },
  evidence: [{ id: 'a', status: 'completed', evidence: 'file verified' }],
  review: { verdict: 'approve', findings: [], verifiedActions: 1, totalActions: 1 },
  summary: 'selesai',
  checklist: null,
  testResult: null,
};

// ── 1. kegagalan terpulihkan (target sama) → lolos ─────────────────────────
{
  const hist = [
    { action: 'write', target: 'hello.py', verified: false, error: 'target sudah ada — write tidak boleh overwrite' },
    { action: 'read', target: 'hello.py', verified: true },
    { action: 'bash', verified: true },
  ];
  const r = evaluateCompletion({ ...base, history: hist });
  check('gate: failure target sama lalu read verified → approved', r.approved === true, r.reason);
  check('verifier: failure target sama lalu read verified → ok', verifyCompletion(hist, 'selesai').ok === true, verifyCompletion(hist, 'selesai').reason);
}

// ── 2. kegagalan terpulihkan (action sama) → lolos ─────────────────────────
{
  const hist = [
    { action: 'bash', verified: false, error: 'exit 1' },
    { action: 'bash', verified: true },
  ];
  check('gate: bash gagal lalu bash sukses → approved', evaluateCompletion({ ...base, history: hist }).approved === true);
}

// ── 3. kegagalan BELUM terpulihkan → tetap ditolak ─────────────────────────
{
  const hist = [{ action: 'bash', verified: false, error: 'fail' }];
  check('gate: failure tanpa pemulihan → tetap ditolak', evaluateCompletion({ ...base, history: hist }).approved === false);
  check('verifier: failure tanpa pemulihan → tetap ditolak', verifyCompletion(hist, 'selesai').ok === false);
  const hist2 = [
    { action: 'write', target: 'a.py', verified: false, error: 'gagal' },
    { action: 'read', target: 'b.py', verified: true },
  ];
  check('gate: failure target beda ga dianggap pulih', evaluateCompletion({ ...base, history: hist2 }).approved === false);
}

console.log(`\n=== HASIL: ${pass} pass, ${fail} fail ===`);
process.exit(fail ? 1 : 0);
