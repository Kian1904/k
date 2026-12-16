import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setWorkspaceRoot } from '../src/core/workspace.ts';
import { runCommand } from '../src/bash.js';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-bash-ws-'));
setWorkspaceRoot(root);
try {
  const result = await runCommand('pwd');
  // M72 (WS-3): bandingkan REALPATH. macOS: /var → /private/var symlink, jadi
  // `pwd` balikin /private/var/... sementara mkdtemp bikin /var/... — isinya
  // sama tapi string-nya beda. realpath() normalisasi dua-duanya.
  const realRoot = fs.realpathSync(root);
  const realOut = fs.realpathSync(result.stdout.trim());
  const ok = result.ok && realOut === realRoot;
  console.log(
    ok
      ? 'PASS bash defaults to workspace cwd'
      : `FAIL bash cwd: got=${result.stdout.trim()} want=${root} (real ${realOut} vs ${realRoot})`
  );
  if (!ok) process.exitCode = 1;
} finally { fs.rmSync(root, { recursive: true, force: true }); }
