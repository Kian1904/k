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
  // Di Windows, `pwd` (Git Bash) kasih path BACKSLASH — normalisasi separator
  // juga, atau perbandingan string selalu gagal.
  const norm = (p) => {
    try {
      return fs.realpathSync(p).replace(/\\/g, '/');
    } catch {
      return String(p).replace(/\\/g, '/');
    }
  };
  const realRoot = norm(root);
  const realOut = norm(result.stdout.trim());
  const ok = result.ok && realOut === realRoot;
  console.log(
    ok
      ? 'PASS bash defaults to workspace cwd'
      : `FAIL bash cwd: got=${JSON.stringify(result.stdout.trim())} want=${JSON.stringify(root)} (norm ${realOut} vs ${realRoot}) stderr=${JSON.stringify(result.stderr)}`
  );
  if (!ok) process.exitCode = 1;
} finally { fs.rmSync(root, { recursive: true, force: true }); }
