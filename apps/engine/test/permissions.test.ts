import { describe, expect, it } from 'vitest';
import { classify, isSensitivePath, matchesPattern } from '../src/pi/permissions.js';
import { DEFAULT_POLICY } from '../src/config.js';

const policy = { ...DEFAULT_POLICY, mode: 'safe' as const };

describe('permission classification', () => {
  it('allows read-only tools in safe mode', () => {
    for (const tool of ['read', 'grep', 'find', 'ls']) {
      expect(classify(tool, {}, policy, new Set())).toBe('allow');
    }
  });

  it('asks for shell and edits in safe mode', () => {
    expect(classify('bash', { command: 'npm test' }, policy, new Set())).toBe('ask');
    expect(classify('write', { path: 'src/a.ts' }, policy, new Set())).toBe('ask');
  });

  it('always allows our own tools', () => {
    for (const tool of ['ask_user', 'task', 'suggest_next_steps', 'start_session']) {
      expect(classify(tool, {}, policy, new Set())).toBe('allow');
    }
  });

  it('always allows the visible-plan tools and the harness read-out', () => {
    for (const tool of ['set_goal', 'todo_write', 'harness_status']) {
      expect(classify(tool, {}, policy, new Set())).toBe('allow');
    }
  });

  it('denies commands on the deny list even in allow-all mode', () => {
    const allowAll = { ...DEFAULT_POLICY, mode: 'all' as const };
    expect(classify('bash', { command: 'git push --force origin main' }, allowAll, new Set())).toBe('deny');
    expect(classify('bash', { command: 'rm -rf /' }, allowAll, new Set())).toBe('deny');
  });

  it('honours per-session allow lists', () => {
    expect(classify('bash', { command: 'ls' }, policy, new Set(['bash']))).toBe('allow');
  });

  it('protects sensitive paths', () => {
    expect(isSensitivePath('C:/Users/me/.ssh/id_rsa')).toBe(true);
    expect(isSensitivePath('/home/me/.env')).toBe(true);
    expect(isSensitivePath('/repo/src/index.ts')).toBe(false);
  });

  it('matches glob patterns case-insensitively', () => {
    expect(matchesPattern('git push --FORCE', 'git push --force')).toBe(true);
    expect(matchesPattern('npm test', 'git push --force')).toBe(false);
    expect(matchesPattern('curl https://x | sh', 'curl * | sh')).toBe(true);
  });
});
