import { afterEach, describe, expect, it, vi } from 'vitest';

/** The engine's config as a boot would load it, with this environment. */
async function bootWith(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  return import('../src/config.js');
}

afterEach(() => {
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.HOWLNESS_DEEPSEEK_KEY_REFUSED;
});

const KEY = `sk-${'0123456789abcdef'.repeat(2)}`;

describe('the DeepSeek key the engine may use', () => {
  it('uses a key that can be one, trimmed', async () => {
    const config = await bootWith({ DEEPSEEK_API_KEY: `  ${KEY}\n` });
    expect(config.deepSeekKey()).toBe(KEY);
    expect(config.deepSeekKeyProblem()).toBeNull();
    expect(config.deepSeekKeyHint()).toBe('sk-012345…cdef');
  });

  it('refuses another service\'s token, takes it out of the environment and says where to fix it', async () => {
    const config = await bootWith({ DEEPSEEK_API_KEY: 'sk-or-v1-0123456789abcdef' });
    expect(config.deepSeekKey()).toBeNull();
    const problem = config.deepSeekKeyProblem();
    expect(problem?.text).toContain('an OpenRouter key');
    expect(problem?.text).toContain('DeepSeek keys start with "sk-"');
    expect(problem?.text).toContain('Settings');
    expect(problem?.foreign).toEqual({ what: 'an OpenRouter key', prefix: 'sk-or-' });
    // PI reads the variable itself, and so would a shell command an agent runs: it must not be left there.
    expect(process.env.DEEPSEEK_API_KEY).toBeUndefined();
    expect(config.deepSeekKeyHint()).toBe('sk-or-v1-…cdef');
  });

  it('describes the stored key the desktop shell refused to hand over', async () => {
    const config = await bootWith({
      DEEPSEEK_API_KEY: undefined,
      HOWLNESS_DEEPSEEK_KEY_REFUSED: JSON.stringify({ foreign: { what: 'a GitHub token', prefix: 'ghp_' } }),
    });
    expect(config.deepSeekKey()).toBeNull();
    expect(config.deepSeekKeyProblem()?.text).toContain('That looks like a GitHub token');
  });

  it('has nothing to say when there is no key at all', async () => {
    const config = await bootWith({ DEEPSEEK_API_KEY: undefined });
    expect(config.deepSeekKey()).toBeNull();
    expect(config.deepSeekKeyProblem()).toBeNull();
    expect(config.deepSeekKeyHint()).toBeNull();
  });

  it('takes a key that passed the shape check, and drops the problem it replaced', async () => {
    const config = await bootWith({ DEEPSEEK_API_KEY: 'sk-ant-api03-abcdefghijklmnop' });
    expect(config.deepSeekKeyProblem()).not.toBeNull();
    config.useDeepSeekKey(KEY);
    expect(config.deepSeekKey()).toBe(KEY);
    expect(config.deepSeekKeyProblem()).toBeNull();
    expect(config.deepSeekKeyHint()).toBe('sk-012345…cdef');
  });
});
