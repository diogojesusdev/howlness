import { describe, expect, it } from 'vitest';
import { parsePrReference, parseUnifiedDiff } from '../src/github.js';
import { cleanReport } from '../src/runs.js';
import { branchNameFor, scopeIdOf, slugify } from '../src/scopes.js';

describe('pull request references', () => {
  it('parses a link', () => {
    expect(parsePrReference('https://github.com/acme/app/pull/12')).toEqual({ host: 'github.com', repo: 'acme/app', number: 12 });
  });

  it('parses the short form', () => {
    expect(parsePrReference('ghe.example.com:team/service#7')).toEqual({ host: 'ghe.example.com', repo: 'team/service', number: 7 });
  });

  it('rejects junk', () => {
    expect(parsePrReference('team/service#7')).toBeNull();
  });
});

describe('diff parsing', () => {
  it('counts added and removed lines per file', () => {
    const patch = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1 +1,2 @@',
      '-old',
      '+new',
      '+more',
      'diff --git a/b.ts b/b.ts',
      '--- a/b.ts',
      '+++ b/b.ts',
      '-gone',
    ].join('\n');
    const files = parseUnifiedDiff(patch);
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({ path: 'a.ts', added: 2, removed: 1 });
    expect(files[1]).toMatchObject({ path: 'b.ts', added: 0, removed: 1 });
  });
});

describe('run reports', () => {
  it('sanitises what the agent wrote', () => {
    const report = cleanReport({
      pids: [process.pid, 12, 12, -1],
      ports: [3000, 99999],
      url: 'http://localhost:3000',
      stopCommand: 'echo stop',
      startedAt: '2026-01-01T00:00:00.000Z',
      extra: 'ignored',
    });
    expect(report?.pids).toEqual([12]);
    expect(report?.ports).toEqual([3000]);
    expect(report?.url).toBe('http://localhost:3000');
  });

  it('returns null for empty reports', () => {
    expect(cleanReport(null)).toBeNull();
    expect(cleanReport({ pids: [], ports: [] })).toBeNull();
  });
});

describe('scope helpers', () => {
  it('derives stable ids', () => {
    expect(scopeIdOf({ kind: 'repo', host: 'GitHub.com', repo: 'Acme/App' })).toBe(scopeIdOf({ kind: 'repo', host: 'github.com', repo: 'acme/app' }));
    expect(scopeIdOf({ kind: 'folder', path: 'C:\\Work\\App' })).toBe(scopeIdOf({ kind: 'folder', path: 'C:\\Work\\App' }));
  });

  it('builds branch names', () => {
    expect(slugify('Fix the login button!')).toBe('fix-the-login-button');
    expect(branchNameFor('Fix the login button', 'sprint-42')).toBe('howl/SPRINT-42-fix-the-login-button');
  });
});
