import { describe, expect, it } from 'vitest';
import { checkOpenRouterKey, openRouterKeyProblemText } from './keyShape';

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

  // The check is shared (`@howlness/protocol`): the engine and the Electron shell refuse the same values, and the
  // shell describes a refused stored key with these same fields.
  it('names the token it found so the app can say which key is saved', () => {
    const shape = checkOpenRouterKey('github_pat_11ABCDEFG0abcdef');
    expect(shape.ok).toBe(false);
    if (!shape.ok) expect(shape.foreign).toEqual({ what: 'a GitHub token', prefix: 'github_pat_' });
    const plain = checkOpenRouterKey('hello-world');
    if (!plain.ok) expect(plain.foreign).toBeNull();
  });

  it('says where to replace it, in the one sentence every surface uses', () => {
    expect(openRouterKeyProblemText({ what: 'a GitHub token', prefix: 'ghp_' })).toBe(
      'That looks like a GitHub token, not an OpenRouter key. OpenRouter keys start with "sk-or-". Replace it in Settings → Setup → Agentic Backend.',
    );
    const shape = checkOpenRouterKey('sk-ant-api03-abcdef');
    if (!shape.ok) expect(shape.reason).toBe(openRouterKeyProblemText(shape.foreign));
  });
});
