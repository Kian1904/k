/**
 * test-sync-hybrid-m79.mjs — M79: hybrid sync (local default, cloud opt-in).
 *
 * Cover: config read/write/validate, onboarding (TTY & non-TTY), git push/pull
 * ke remote LOKAL (bare repo — tanpa jaringan), auto-evolve config.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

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

let CONFIG;
let ONBOARD;
let SYNCCFG;
let SYNCEXEC;

async function loadModules() {
  CONFIG = await import('../src/config-store.ts');
  ONBOARD = await import('../src/core/onboarding.ts');
  SYNCCFG = await import('../src/core/memory-sync-config.ts');
  SYNCEXEC = await import('../src/core/memory-sync-exec.ts');
}

async function withHome(fn) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-m79-'));
  const prevHome = process.env.HOME;
  const prevCfg = process.env.K_MEMORY_VAULT;
  process.env.HOME = base;
  process.env.K_MEMORY_VAULT = path.join(base, 'vault');
  try {
    await fn(base);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevCfg === undefined) delete process.env.K_MEMORY_VAULT;
    else process.env.K_MEMORY_VAULT = prevCfg;
    try { fs.rmSync(base, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function main() {
  await loadModules();

  await test('default config: mode LOCAL, tanpa remote', async () => {
    await withHome(() => {
      const cfg = SYNCCFG.readSyncConfig('/tmp/ga-ada-kian-m79.yaml');
      assert.equal(cfg.mode, 'local');
      assert.equal(cfg.remote, '');
      assert.equal(cfg.transport, 'git');
      assert.equal(cfg.branch, 'memory-sync');
      assert.equal(cfg.auto, false);
    });
  });

  await test('writeSyncConfig: tulis & baca balik (roundtrip)', async () => {
    await withHome((base) => {
      const cfgPath = path.join(base, 'config.local.yaml');
      const merged = SYNCCFG.writeSyncConfig(
        { mode: 'cloud', remote: 'https://github.com/x/notes.git', transport: 'git', auto: true },
        cfgPath,
      );
      assert.equal(merged.mode, 'cloud');
      assert.equal(merged.auto, true);
      const reread = SYNCCFG.readSyncConfig(cfgPath);
      assert.equal(reread.mode, 'cloud');
      assert.equal(reread.remote, 'https://github.com/x/notes.git');
      // Key lain di file ga ke-rusak
      fs.appendFileSync(cfgPath, 'routing:\n  primary: test\n');
      const reread2 = SYNCCFG.readSyncConfig(cfgPath);
      assert.equal(reread2.mode, 'cloud', 'sync config tetap ada setelah file diutak-atik');
    });
  });

  await test('validate: cloud tanpa remote → error jelas; local → null', async () => {
    assert.equal(SYNCCFG.validateSyncConfig({ mode: 'local', remote: '', transport: 'git', branch: 'b', auto: false }), null);
    const err = SYNCCFG.validateSyncConfig({ mode: 'cloud', remote: '', transport: 'git', branch: 'b', auto: false });
    assert.match(err, /remote/);
    const err2 = SYNCCFG.validateSyncConfig({ mode: 'cloud', remote: 'bukan-url', transport: 'git', branch: 'b', auto: false });
    assert.match(err2, /bukan URL/);
    const ok = SYNCCFG.validateSyncConfig({ mode: 'cloud', remote: 'https://github.com/x/y.git', transport: 'git', branch: 'b', auto: false });
    assert.equal(ok, null);
  });

  await test('needsOnboarding: config ga ada → true; ada → false', async () => {
    await withHome((base) => {
      // needsOnboarding baca CONFIG_LOCAL_PATH default (repo root). Untuk test,
      // pakai path eksplisit.
      assert.equal(ONBOARD.needsOnboarding(path.join(base, 'ga-ada.yaml')), true);
      fs.writeFileSync(path.join(base, 'ada.yaml'), 'sync:\n  mode: local\n');
      assert.equal(ONBOARD.needsOnboarding(path.join(base, 'ada.yaml')), false);
    });
  });

  await test('onboarding non-TTY: skip total, langsung local (ga nanya)', async () => {
    await withHome(async (base) => {
      // stdin/stdout bukan TTY di test → runOnboarding harus langsung return.
      const r = await ONBOARD.runOnboarding({ force: true });
      assert.equal(r.asked, false);
      assert.equal(r.config.mode, 'local');
    });
  });

  await test('git push/pull: bare repo lokal sebagai remote (E2E tanpa jaringan)', async () => {
    await withHome(async (base) => {
      const { exportNotes, serializeBundle, parseBundle } = await import('../src/core/memory-sync.ts');
      const vault = path.join(base, 'vault');
      fs.mkdirSync(vault, { recursive: true });
      fs.writeFileSync(path.join(vault, 'n1.md'), '---\nid: n1\n---\n\nisi uji', 'utf8');
      // Bare repo = remote
      const remoteDir = path.join(base, 'remote.git');
      execFileSync('git', ['init', '--bare', '-q', remoteDir]);
      // git butuh identitas di env test
      const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

      const cfg = {
        mode: 'cloud',
        remote: remoteDir,
        transport: 'git',
        branch: 'memory-sync',
        auto: false,
      };
      const push = SYNCEXEC.pushBundle(cfg);
      assert.equal(push.ok, true, `push gagal: ${push.detail}`);
      assert.match(push.detail, /note/, `detail aneh: ${push.detail}`);

      // Bundle udah ada di remote? — clone & cek
      const checkDir = path.join(base, 'check');
      execFileSync('git', ['clone', '-q', '--branch', 'memory-sync', remoteDir, checkDir], { env });
      assert.ok(fs.existsSync(path.join(checkDir, 'bundle.json')));
      const b = parseBundle(fs.readFileSync(path.join(checkDir, 'bundle.json'), 'utf8'));
      assert.ok(b.notes.length >= 1, 'bundle ga boleh kosong');
      assert.ok(b.notes.some((n) => n.file === 'n1.md'), 'n1.md harus ada di bundle');

      // PULL di "device lain" (HOME + K_MEMORY_VAULT beda, vault kosong)
      const dev2 = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-dev2-'));
      const prevHome = process.env.HOME;
      const prevVault = process.env.K_MEMORY_VAULT;
      process.env.HOME = dev2;
      process.env.K_MEMORY_VAULT = path.join(dev2, 'vault');
      try {
        fs.mkdirSync(path.join(dev2, 'vault'), { recursive: true });
        const pull = SYNCEXEC.pullBundle(cfg);
        assert.equal(pull.ok, true, `pull gagal: ${pull.detail}`);
        // Konten di enrich pipeline (frontmatter title/type/created ditambah)
        // — yang penting: BODY + id tetap terbawa utuh ke device kedua.
        const got = fs.readFileSync(path.join(dev2, 'vault', 'n1.md'), 'utf8');
        assert.ok(got.includes('id: n1'), 'id harus terbawa');
        assert.ok(got.includes('isi uji'), 'body harus terbawa utuh');
      } finally {
        if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
        if (prevVault === undefined) delete process.env.K_MEMORY_VAULT; else process.env.K_MEMORY_VAULT = prevVault;
        try { fs.rmSync(dev2, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    });
  });

  await test('push idempoten: push dua kali, yang kedua "sudah sinkron"', async () => {
    await withHome(async (base) => {
      const vault = path.join(base, 'vault');
      fs.mkdirSync(vault, { recursive: true });
      fs.writeFileSync(path.join(vault, 'a.md'), '---\nid: a\n---\n\naaa', 'utf8');
      const remoteDir = path.join(base, 'remote.git');
      execFileSync('git', ['init', '--bare', '-q', remoteDir]);
      const cfg = { mode: 'cloud', remote: remoteDir, transport: 'git', branch: 'memory-sync', auto: false };
      const p1 = SYNCEXEC.pushBundle(cfg);
      assert.equal(p1.ok, true);
      const p2 = SYNCEXEC.pushBundle(cfg);
      assert.equal(p2.ok, true, `push kedua gagal: ${p2.detail}`);
      console.error('DBG p2:', p2.detail);
      assert.match(p2.detail, /sinkron/, 'push kedua harus deteksi tidak ada perubahan');
    });
  });

  console.log(`\n=== TOTAL: ${pass} pass, ${fail} fail ===`);
  process.exit(fail > 0 ? 1 : 0);
}
main();
