/**
 * test-code-action-m71.mjs — M71 (WS-4 T1): action python/node.
 *
 * Cover: eksekutor (runtime resolve, timeout, output clamp, runtime hilang),
 * parser CODE: di plan.ts, dan integrasi branch run-task.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeCode } from '../src/core/execution/code.ts';

let pass = 0;
let fail = 0;
let skip = 0;
async function test(name, fn) {
  try {
    const r = await fn();
    if (r === 'skip') {
      skip++;
      console.log(`skip ${name}`);
      return;
    }
    pass++;
    console.log(`ok   ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL ${name}: ${e.message}`);
  }
}

/**
 * M72 (WS-3): python tidak ada di semua platform (Windows CI belum punya
 * Python). Test python yang butuh runtime asli di-SKIP kalau ga ada — itu
 * konfigurasi environment, bukan kegagalan produk. Test node selalu jalan.
 */
function hasPython() {
  const sep = process.platform === 'win32' ? ';' : ':';
  const pathDirs = (process.env.PATH || '').split(sep).filter(Boolean);
  const names = process.platform === 'win32' ? ['python.exe', 'python3.exe', 'python'] : ['python3', 'python'];
  for (const dir of pathDirs) {
    for (const n of names) {
      const full = path.join(dir, n);
      try {
        fs.accessSync(full, fs.constants.X_OK);
      } catch { continue; }
      //_existensi ≠ bisa jalan: Windows Store "python3" alias nge-launch
      // Store, bukan interpreter. Probe beneran (synchronous).
      try {
        execFileSync(full, ['--version'], { stdio: 'ignore', timeout: 5000 });
        return true;
      } catch { /* stub / tidak jalan */ }
    }
  }
  return false;
}

const pythonAvailable = hasPython();

async function main() {
  await test('python: kode dijalankan, stdout jadi hasil', async () => {
    if (!pythonAvailable) return 'skip';
    const r = await executeCode('python', 'print(2 + 3)');
    assert.ok(r.ok, `gagal: ${r.stderr}`);
    assert.equal(r.stdout.trim(), '5');
    assert.equal(r.missingRuntime, false);
    assert.ok(r.runtime, 'runtime ga ke-detect');
  });

  await test('python: stdout multi-baris dipertahankan', async () => {
    if (!pythonAvailable) return 'skip';
    const r = await executeCode('python', 'print("a")\nprint("b")');
    assert.ok(r.ok);
    assert.match(r.stdout, /a/);
    assert.match(r.stdout, /b/);
  });

  await test('python: kode salah → stderr + ok=false, bukan crash', async () => {
    if (!pythonAvailable) return 'skip';
    const r = await executeCode('python', 'raise ValueError("boom")');
    assert.equal(r.ok, false);
    assert.match(r.stderr, /boom/);
    assert.equal(r.missingRuntime, false);
  });

  await test('node: kode JS dijalankan', async () => {
    const r = await executeCode('node', 'console.log(6 * 7)');
    assert.ok(r.ok, `gagal: ${r.stderr}`);
    assert.equal(r.stdout.trim(), '42');
  });

  await test('runtime hilang → error jelas, bukan enigmatic', async () => {
    const r = await executeCode('python', 'print(1)', {
      resolve: async () => null,
    });
    assert.equal(r.ok, false);
    assert.equal(r.missingRuntime, true);
    assert.equal(r.code, 127);
    assert.match(r.stderr, /tidak ditemukan/);
    assert.match(r.stderr, /bash/, 'harus kasih alternatif');
  });

  await test('timeout → timedOut=true + pesan jelas', async () => {
    const r = await executeCode('python', 'import time\ntime.sleep(30)', {
      resolve: async () => process.execPath,
      run: async () => {
        await new Promise((r2) => setTimeout(r2, 50));
        throw Object.assign(new Error('timeout'), { killed: true, signal: 'SIGTERM', stdout: '', stderr: '' });
      },
    });
    assert.equal(r.ok, false);
    assert.equal(r.timedOut, true);
    assert.match(r.stderr, /kehabisan waktu/);
  });

  await test('output kepanjangan di-clamp + ditandai truncated', async () => {
    const r = await executeCode('python', 'print("x" * 50000)', {
      resolve: async () => process.execPath,
      run: async () => ({ stdout: 'x'.repeat(50000), stderr: '', code: 0 }),
    });
    assert.ok(r.truncated, 'truncated ga ke-set');
    assert.ok(r.stdout.length < 50000, 'output ga dipotong');
    assert.match(r.stdout, /dipotong/);
  });

  await test('resolver: pakai env override K_CODE_PYTHON', async () => {
    process.env.K_CODE_PYTHON = '/custom/python3';
    const r = await executeCode('python', 'print("v")', {
      resolve: async () => '/custom/python3',
    });
    assert.equal(r.runtime, '/custom/python3');
    delete process.env.K_CODE_PYTHON;
  });

  await test('parser plan.ts: ACTION python + CODE: ke-parse', async () => {
    // M83: regex ACTION sekarang di-generate dari tool registry (bukan
    // hardcode di plan.ts). Cek perilakunya: actionPattern harus kenal
    // python/node, dan planStep harus parse ACTION python + blok CODE.
    const { planStep } = await import('../src/plan.ts');
    const { actionPattern } = await import('../src/core/tool-registry.ts');
    assert.ok(actionPattern().includes('python') && actionPattern().includes('node'),
      'actionPattern harus punya python + node');
    const fakeAsk = async () => 'REASONING: hitung\nACTION: python\nCODE: |\n  print(1+1)';
    const step = await planStep(fakeAsk, {
      instruction: 'hitung', fileSnapshot: '', history: [], agentMd: null,
      recentMemory: null, availableTools: [], webSearchCount: 0,
    });
    assert.equal(step.action, 'python');
    assert.ok((step.code || '').includes('print(1+1)'), 'CODE harus ke-parse');
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = fs.readFileSync(path.join(here, '../src/plan.ts'), 'utf8');
    assert.ok(src.includes('CODE:'), 'harus ada parsing CODE:');
  });

  await test('prompt system: format ACTION python & node ada', async () => {
    const { ACTION_FORMAT } = await import('../src/prompts/system.js');
    assert.ok(ACTION_FORMAT.includes('ACTION: python'), 'format python kurang');
    assert.ok(ACTION_FORMAT.includes('ACTION: node'), 'format node kurang');
    assert.ok(ACTION_FORMAT.includes('CODE:'), 'format CODE kurang');
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail${skip ? `, ${skip} skip` : ''} ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
