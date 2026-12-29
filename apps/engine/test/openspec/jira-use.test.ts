import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { usesJira } from '../../src/features/openspec/jira-use.js';

const dirs: string[] = [];
const root = (files: Record<string, string> = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-jira-'));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, 'openspec'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'openspec', name), text);
  return dir;
};
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

describe('usesJira', () => {
  it('sees two changes named after issues of one project, archived ones included', () => {
    expect(usesJira(root(), ['proj-123-add-login', '2026-11-02-proj-98-fix-logout'])).toBe(true);
  });
  it('does not take one key, plain numbers or the same change twice as proof', () => {
    expect(usesJira(root(), ['proj-123-add-login'])).toBe(false);
    expect(usesJira(root(), ['fix-404-page', 'fix-500-page', 'add-dark-mode'])).toBe(false);
    expect(usesJira(root(), ['proj-123-a', 'proj-123-b'])).toBe(false);
  });
  it('reads the project\'s own notes, but not the examples in the generated config\'s comments', () => {
    expect(usesJira(root({ 'config.yaml': 'schema: spec-driven\ncontext: |\n  Every change has a Jira issue.\n' }), [])).toBe(true);
    expect(usesJira(root({ 'config.yaml': 'schema: spec-driven\n# context: we use Jira\n' }), [])).toBe(false);
    expect(usesJira(root(), [])).toBe(false);
  });
});
