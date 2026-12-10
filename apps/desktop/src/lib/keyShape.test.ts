import { describe, expect, it } from 'vitest';
import { checkOpenRouterKey } from './keyShape';

describe('checkOpenRouterKey', () => {
  it('accepts a real OpenRouter key, with or without surrounding whitespace', () => {
    expect(checkOpenRouterKey('sk-or-v1-abcdef0123456789')).toEqual({ ok: true, key: 'sk-or-v1-abcdef0123456789' });
    expect(checkOpenRouterKey('  sk-or-v1-abcdef\n')).toEqual({ ok: true, key: 'sk-or-v1-abcdef' });
  });

  it('names the provider of a key from somewhere else', () => {
    const cases: Array<[string, string]> = [
      ['ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'GitHub token'],
      ['  github_pat_11ABCDEFG0abcdef', 'GitHub token'],
      ['sk-ant-api03-abcdef', 'Anthropic'],
      ['sk-proj-abcdef', 'OpenAI'],
    ];
    for (const [key, what] of cases) {
      const result = checkOpenRouterKey(key);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toContain(what);
    }
  });

  it('rejects anything else that is not sk-or-', () => {
    const result = checkOpenRouterKey('hello-world');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('sk-or-');
  });

  it('rejects empty, whitespace-only and non-text values', () => {
    expect(checkOpenRouterKey('').ok).toBe(false);
    expect(checkOpenRouterKey('   \t ').ok).toBe(false);
    expect(checkOpenRouterKey(undefined).ok).toBe(false);
  });

  it('never repeats the key in the reason', () => {
    const key = 'ghp_SECRETSECRETSECRET';
    const result = checkOpenRouterKey(key);
    if (!result.ok) expect(result.reason).not.toContain('SECRET');
  });
});
