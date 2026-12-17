import { describe, expect, it } from 'vitest';
import { keyHint } from '../src/config.js';
import { friendlyProviderError, providerFailure } from '../src/provider-errors.js';

const OPENROUTER_401 = '401: {"message":"Missing Authentication header","code":401}';
const ANTHROPIC_401 = '401 {"type":"error","error":{"type":"authentication_error","message":"Missing Authentication header"}}';

describe('providerFailure', () => {
  it('reads a failed assistant message', () => {
    expect(providerFailure({ stopReason: 'error', errorMessage: 'boom' })).toBe('boom');
    expect(providerFailure({ errorMessage: 'boom' })).toBe('boom');
    expect(providerFailure({ stopReason: 'error' })).toMatch(/failed/);
  });

  it('leaves a normal or stopped turn alone', () => {
    expect(providerFailure({ stopReason: 'stop' })).toBeNull();
    expect(providerFailure({ stopReason: 'aborted' })).toBeNull();
    expect(providerFailure({})).toBeNull();
  });
});

describe('friendlyProviderError', () => {
  it('says a non-sk-or key is not an OpenRouter key, without printing it', () => {
    const key = 'ghp_SECRETSECRETSECRETSECRET0123456789';
    for (const raw of [OPENROUTER_401, ANTHROPIC_401]) {
      const text = friendlyProviderError(raw, key);
      expect(text).toContain('not an OpenRouter key');
      expect(text).toContain('Settings');
      expect(text).toContain('ghp_');
      expect(text).not.toContain('SECRET');
    }
  });

  it('points at the key when a well-formed one is refused', () => {
    const text = friendlyProviderError(OPENROUTER_401, 'sk-or-v1-0123456789abcdef');
    expect(text).toContain('rejected the API key');
    expect(text).toContain('Missing Authentication header');
  });

  it('says so when there is no key at all', () => {
    expect(friendlyProviderError(OPENROUTER_401, null)).toContain('no API key');
  });

  it('passes an error it does not recognise through unchanged', () => {
    expect(friendlyProviderError('429 rate limited, retry later', 'sk-or-v1-abc')).toBe('429 rate limited, retry later');
    expect(friendlyProviderError('socket hang up', 'ghp_abc')).toBe('socket hang up');
  });

  it('names DeepSeek when that provider refused the key', () => {
    const deepseek = `sk-${'0123456789abcdef'.repeat(2)}`;
    const rejected = friendlyProviderError(OPENROUTER_401, deepseek, 'deepseek');
    expect(rejected).toContain('DeepSeek rejected the API key');
    expect(rejected).toContain('Settings');
    expect(rejected).not.toContain(deepseek);
    expect(friendlyProviderError(OPENROUTER_401, 'sk-or-v1-0123456789abcdef', 'deepseek')).toContain('not a DeepSeek key');
    expect(friendlyProviderError(OPENROUTER_401, null, 'deepseek')).toContain('no API key');
  });
});

describe('keyHint', () => {
  it('shows the prefix and the last four characters only', () => {
    const key = 'sk-or-v1-0123456789abcdef0123456789abcdefVVNa';
    const hint = keyHint(key);
    expect(hint).toBe('sk-or-v1-…VVNa');
    expect(hint).not.toContain('0123456789abcdef');
  });

  it('never reveals a short key and has nothing for no key', () => {
    expect(keyHint('abcdef')).toBe('abc…');
    expect(keyHint(null)).toBeNull();
  });
});
