import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setWorkspaceRoot } from '../src/core/workspace.ts';
import { runCommand } from '../src/bash.js';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kian-bash-ws-'));
setWorkspaceRoot(root);
try {
  const result = await runCommand('pwd');
  // M72 (WS-3): banding path secara ROBUST lintas-OS. Dua masalah nyata:
  //  1. macOS: /var & /tmp symlink ke /private/* → realpath normalisasi.
  //  2. Windows+Git Bash: `pwd` balas path MSYS (/tmp/...) sementara Node
  //     os.tmpdir() = C:\Users\...\Temp — dua "nama" untuk folder yang sama.
  //     Karena itu: kalau path MSYS-nya TIDAK match, tanya juga `pwd -W`
  //     (MSYS-only, kasih path Windows) — satu dari dua pasti cocok.
  const norm = (p) => {
    try {
      return fs.realpathSync(p).replace(/\\/g, '/').replace(/\/+$/, '');
    } catch {
      return String(p).replace(/\\/g, '/').replace(/\/+$/, '');
    }
  };
  const realRoot = norm(root);
  const out = result.stdout.trim();
  const candidates = [norm(out)];
  if (process.platform === 'win32') {
    try {
      const win = await runCommand('pwd -W');
      if (win.ok && win.stdout.trim()) candidates.push(norm(win.stdout.trim()));
    } catch { /* pwd -W tidak ada */ }
  }
  const ok = result.ok && candidates.includes(realRoot);
  console.log(
    ok
      ? 'PASS bash defaults to workspace cwd'
      : `FAIL bash cwd: got=${JSON.stringify(out)} want=${JSON.stringify(root)} (norm ${candidates.join(' | ')} vs ${realRoot}) stderr=${JSON.stringify(result.stderr)}`
  );
  if (!ok) process.exitCode = 1;
} finally { fs.rmSync(root, { recursive: true, force: true }); }
