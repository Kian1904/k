// src/core/skills.ts — M109: skill (prosedur terdokumentasi) yang agent buat
// sendiri dari memory. Skill disimpan sebagai .md file di ~/.kian_data/skills/.
//
// Setiap skill punya frontmatter YAML minimal (name, description) + body
// markdown. Agent bisa ACTION: make_tool → nulis plugin + skill sekaligus.
//
// Written by K'

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface SkillDef {
  name: string;
  description: string;
  body: string;
}

const NAME_RE = /^[a-z][a-z0-9_]{1,48}$/;

function homeDir(): string {
  return process.env.HOME || os.homedir();
}

export function skillsDir(): string {
  return path.join(homeDir(), '.kian_data', 'skills');
}

function skillPath(name: string): string {
  return path.join(skillsDir(), `${name}.md`);
}

/** Baca semua skill dari disk. */
export function listSkills(): SkillDef[] {
  const dir = skillsDir();
  if (!fs.existsSync(dir)) return [];
  const out: SkillDef[] = [];
  try {
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.md'))) {
      const p = path.join(dir, f);
      try {
        const raw = fs.readFileSync(p, 'utf8');
        const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
        if (!m) continue;
        const meta = parseFrontmatter(m[1]);
        const name = path.basename(f, '.md');
        if (!name || !NAME_RE.test(name)) continue;
        if (meta.name && meta.name !== name) continue;
        out.push({ name, description: meta.description || meta.summary || '', body: m[2].trim() });
      } catch { /* skip corrupt file */ }
    }
  } catch { /* dir might be unreadable */ }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Baca satu skill by name (undefined kalau ga ada). */
export function readSkill(name: string): SkillDef | undefined {
  const n = String(name ?? '').trim();
  if (!NAME_RE.test(n)) return undefined;
  const p = skillPath(n);
  if (!fs.existsSync(p)) return undefined;
  try {
    const raw = fs.readFileSync(p, 'utf8');
    const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!m) return undefined;
    const meta = parseFrontmatter(m[1]);
    return { name: n, description: meta.description || meta.summary || '', body: m[2].trim() };
  } catch { return undefined; }
}

/** Tulis skill baru / overwrite. */
export function writeSkill(skill: SkillDef): void {
  const n = String(skill.name ?? '').trim();
  if (!NAME_RE.test(n)) throw new Error(`invalid skill name: "${n}"`);
  const dir = skillsDir();
  fs.mkdirSync(dir, { recursive: true });
  const frontmatter = [
    '---',
    `name: ${n}`,
    `description: ${String(skill.description ?? '').trim()}`,
    '---',
  ];
  const body = String(skill.body ?? '').trim();
  const content = frontmatter.join('\n') + '\n\n' + body + '\n';
  fs.writeFileSync(skillPath(n), content, 'utf8');
}

/** Hapus skill. */
export function deleteSkill(name: string): boolean {
  const n = String(name ?? '').trim();
  if (!NAME_RE.test(n)) return false;
  const p = skillPath(n);
  if (!fs.existsSync(p)) return false;
  try { fs.unlinkSync(p); return true; } catch { return false; }
}

/** Format index buat prompt system: "Skills tersedia:\n- name: desc". */
export function formatSkillsForPrompt(): string {
  const skills = listSkills();
  if (skills.length === 0) return '';
  return '\n\n### Skills\n' + skills.map((s) => `- ${s.name}: ${s.description.slice(0, 120)}`).join('\n') +
    '\n\nKalau ada prosedur berulang di memory, bikin tool baru dengan ACTION: make_tool (plugin + skill otomatis).';
}

function parseFrontmatter(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}
