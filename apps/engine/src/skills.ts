import fs from 'node:fs';
import path from 'node:path';
import type { SkillInfo } from '@howlness/protocol';
import { paths } from './paths.js';

/**
 * The skills available to a session in `cwd`: project skills, `.agents` skills
 * and the harness's own. Used by `/api/skills` and by the session digest, so a
 * coordinating session can choose the skills a new session should load.
 */
export function scanSkills(cwd: string): SkillInfo[] {
  const dirs = [
    path.join(cwd, '.pi', 'skills'),
    path.join(cwd, '.agents', 'skills'),
    path.join(paths.root(), 'skills'),
  ];
  const found: SkillInfo[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const file = path.join(dir, entry.name, 'SKILL.md');
      if (!fs.existsSync(file)) continue;
      const raw = fs.readFileSync(file, 'utf8');
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)?.[1] ?? '';
      const name = /^name:\s*(.+)$/m.exec(front)?.[1]?.trim() ?? entry.name;
      const description = /^description:\s*(.+)$/m.exec(front)?.[1]?.trim() ?? '';
      if (seen.has(name)) continue;
      seen.add(name);
      found.push({ name, description, source: dir.includes('.pi') ? 'project' : dir.includes('.agents') ? 'agents' : 'howlness', path: file });
    }
  }
  return found;
}
