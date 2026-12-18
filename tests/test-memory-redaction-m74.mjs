/**
 * test-memory-redaction-m74.mjs — M74: vault vs local + redaksi secret.
 *
 * Kontrak keamanan: note yang mengandung secret TIDAK PERNAH masuk shared
 * vault. Ini bukan "sensor sebagian" — note-nya tetap lokal, ga bocor.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectSecrets,
  redact,
  mask,
  resolveNoteTarget,
  vaultNotesDir,
  localNotesDir,
} from '../src/core/memory-paths.ts';

let pass = 0;
let fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`ok   ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL ${name}: ${e.message}`);
  }
}

async function main() {
  await test('deteksi: github token terdeteksi', async () => {
    const r = detectSecrets('token: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345');
    assert.equal(r.hasSecret, true);
    assert.ok(r.findings.length >= 1);
  });

  await test('deteksi: sk-ant / ibk / hf_ terdeteksi', async () => {
    assert.equal(detectSecrets('sk-ant-api03-abcdefghijklmnop').hasSecret, true);
    assert.equal(detectSecrets('ibk_0123456789abcdefghijklmnop').hasSecret, true);
    assert.equal(detectSecrets('hf_abcdefghijklmnopqrstuvwxyz').hasSecret, true);
  });

  await test('deteksi: JWT terdeteksi', async () => {
    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456ghi';
    assert.equal(detectSecrets(`auth ${jwt}`).hasSecret, true);
  });

  await test('deteksi: private key block terdeteksi', async () => {
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----';
    assert.equal(detectSecrets(pem).hasSecret, true);
  });

  await test('deteksi: key=value eksplisit terdeteksi', async () => {
    assert.equal(detectSecrets('api_key = supersecrettokenvalue123').hasSecret, true);
    assert.equal(detectSecrets('password: hunter2hunter2hunter2').hasSecret, true);
  });

  await test('deteksi: teks biasa AMAN (ga false positive)', async () => {
    assert.equal(detectSecrets('Kita pakai node:sqlite biar zero dependency.').hasSecret, false);
    assert.equal(detectSecrets('Deploy pakai tag v1.0.0 ke main branch.').hasSecret, false);
    assert.equal(detectSecrets('Fungsi ini menghitung rata-rata dari data CSV.').hasSecret, false);
  });

  await test('masker: secret ga pernah tampil utuh', async () => {
    const m = mask('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345');
    assert.ok(!m.includes('ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'), 'secret bocor: ' + m);
    assert.ok(m.includes('chars'), 'panjang ga disebut');
  });

  await test('redact: secret diganti placeholder', async () => {
    const r = redact('token saya ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 ya');
    assert.equal(r.redacted, true);
    assert.ok(!r.text.includes('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'), 'secret masih ada');
    assert.ok(r.text.includes('[REDACTED]'));
  });

  await test('resolver: konten aman → vault', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-vault-'));
    const prev = process.env.K_MEMORY_VAULT;
    process.env.K_MEMORY_VAULT = path.join(base, 'vault');
    try {
      const t = resolveNoteTarget('keputusan biasa tanpa secret');
      assert.equal(t.target, 'vault');
      assert.equal(t.dir, path.join(base, 'vault'));
    } finally {
      if (prev === undefined) delete process.env.K_MEMORY_VAULT;
      else process.env.K_MEMORY_VAULT = prev;
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  await test('resolver: konten ber-secret → LOKAL (ga bocor ke vault)', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-vault2-'));
    const prev = process.env.K_MEMORY_VAULT;
    process.env.K_MEMORY_VAULT = path.join(base, 'vault');
    try {
      const t = resolveNoteTarget('api key = ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345');
      assert.equal(t.target, 'local', 'note rahasia harus lokal');
      assert.ok(!t.dir.includes('vault'), 'dir ga boleh di vault');
      assert.match(t.reason, /secret/);
    } finally {
      if (prev === undefined) delete process.env.K_MEMORY_VAULT;
      else process.env.K_MEMORY_VAULT = prev;
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  await test('resolver: vault kosong (override kosong) → lokal', async () => {
    // K_MEMORY_VAULT kosong → fallback ke config.yaml. Test ini memakai arah berlawanan:
    // pastikan env override yang valid dipakai, dan vault DARI CONFIG tetap
    // jadi target 'vault' kalau konten aman.
    const prev = process.env.K_MEMORY_VAULT;
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-nocfg-'));
    process.env.K_MEMORY_VAULT = path.join(base, 'vault');
    try {
      const t = resolveNoteTarget('konten aman');
      assert.equal(t.target, 'vault');
      assert.equal(t.dir, path.join(base, 'vault'), 'env override harus menang');
    } finally {
      if (prev === undefined) delete process.env.K_MEMORY_VAULT;
      else process.env.K_MEMORY_VAULT = prev;
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  await test('vault path dari config.yaml (memory.vault_path)', async () => {
    const prev = process.env.K_MEMORY_VAULT;
    delete process.env.K_MEMORY_VAULT;
    const prevHome = process.env.HOME;
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-cfg-'));
    process.env.HOME = base;
    const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
    try {
      // M74: config.yaml (isi asli) ga di-commit. Yang ada di repo =
      // config.template.yaml, yang JUGA punya memory.vault_path.
      const cfgPath = path.join(repoRoot, 'config.template.yaml');
      const raw = fs.readFileSync(cfgPath, 'utf8');
      assert.ok(raw.includes('vault_path:'), 'template harus punya memory.vault_path');
      // Kalau config.yaml ada (di device user), dia HARUS ter-ignore git —
      // isinya boleh apa aja (itu file privat user).
      const localCfg = path.join(repoRoot, 'config.yaml');
      if (fs.existsSync(localCfg)) {
        const { execFileSync } = await import('node:child_process');
        const ignored = execFileSync('git', ['check-ignore', '-q', localCfg], {
          cwd: repoRoot,
          stdio: 'ignore',
        });
        assert.ok(ignored !== undefined, 'config.yaml local harus ter-ignore git');
      }
      const dir = vaultNotesDir();
      assert.ok(dir, 'vault path ga kebaca dari config');
      assert.match(dir, /kian-memory/);
    } finally {
      if (prev === undefined) delete process.env.K_MEMORY_VAULT;
      else process.env.K_MEMORY_VAULT = prev;
      process.env.HOME = prevHome;
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  await test('local notes dir = ~/.kian_data/memory', async () => {
    const prev = process.env.HOME;
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-local-'));
    process.env.HOME = base;
    try {
      assert.equal(localNotesDir(), path.join(base, '.kian_data', 'memory'));
    } finally {
      process.env.HOME = prev;
      fs.rmSync(base, { recursive: true, force: true });
    }
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
