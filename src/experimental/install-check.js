// M67: install/upgrade hardening — validasi instalasi, cek dependencies.
// Written by K'

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

export function validateInstall({ requiredFiles = [], cwd = process.cwd() } = {}) {
  const missing = requiredFiles.filter(f => !fs.existsSync(path.join(cwd, f)));
  return { valid: missing.length === 0, missing };
}

export function checkDependencies(deps = []) {
  return deps.map(name => {
    // M72 (WS-3): `command -v` cuma ada di shell unix → di Windows selalu
    // "not found". Cek lewat PATH langsung (cross-platform, tanpa shell).
    if (whichBinary(name)) return { name, found: true };
    try {
      execSync(`command -v ${name} 2>/dev/null`, { stdio: 'ignore' });
      return { name, found: true };
    } catch {
      return { name, found: false };
    }
  });
}

/** Cari executable di PATH — cross-platform (Windows pakai PATHEXT). */
function whichBinary(name) {
  const sep = process.platform === 'win32' ? ';' : ':';
  const exts =
    process.platform === 'win32'
      ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
      : [''];
  const dirs = (process.env.PATH || '').split(sep).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, name + ext);
      try {
        fs.accessSync(full, fs.constants.X_OK);
        return true;
      } catch { /* next */ }
    }
    // Unix: file tanpa ekstensi
    if (exts.length === 1) {
      try {
        fs.accessSync(path.join(dir, name), fs.constants.X_OK);
        return true;
      } catch { /* next */ }
    }
  }
  return false;
}

export function getInstallReport({ files = [], deps = [] } = {}) {
  const lines = ['Install check:'];
  lines.push(`  Files: ${files.length} checked`);
  for (const d of deps) {
    lines.push(`  ${d.found ? '✓' : '✗'} ${d.name}`);
  }
  return lines.join('\n');
}
