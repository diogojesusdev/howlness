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
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.HOWLNESS_OPENROUTER_KEY_REFUSED;
});

describe('the OpenRouter key the engine may use', () => {
  it('uses a key that can be one, trimmed', async () => {
    const config = await bootWith({ OPENROUTER_API_KEY: '  sk-or-v1-abcdef0123456789\n' });
    expect(config.openRouterKey()).toBe('sk-or-v1-abcdef0123456789');
    expect(config.openRouterKeyProblem()).toBeNull();
  });

  it('refuses a token from another service, takes it out of the environment and says where to fix it', async () => {
    const config = await bootWith({ OPENROUTER_API_KEY: 'ghp_SECRETSECRETSECRET0123456789' });
    expect(config.openRouterKey()).toBeNull();
    const problem = config.openRouterKeyProblem();
    expect(problem?.text).toContain('GitHub token');
    expect(problem?.text).toContain('Settings');
    expect(problem?.foreign).toEqual({ what: 'a GitHub token', prefix: 'ghp_' });
    // PI reads the variable itself, and so would a shell command an agent runs: it must not be left there.
    expect(process.env.OPENROUTER_API_KEY).toBeUndefined();
    // The fingerprint is still shown, so the user knows which key is stored.
    expect(config.openRouterKeyHint()).toBe('ghp_SECRE…6789');
  });

  it('describes the stored key the desktop shell refused to hand over', async () => {
    const config = await bootWith({
      OPENROUTER_API_KEY: undefined,
      HOWLNESS_OPENROUTER_KEY_REFUSED: JSON.stringify({ foreign: { what: 'a GitHub token', prefix: 'ghp_' } }),
    });
    expect(config.openRouterKey()).toBeNull();
    expect(config.openRouterKeyProblem()?.text).toContain('That looks like a GitHub token');
  });

  it('has nothing to say when there is no key at all', async () => {
    const config = await bootWith({ OPENROUTER_API_KEY: undefined });
    expect(config.openRouterKey()).toBeNull();
    expect(config.openRouterKeyProblem()).toBeNull();
    expect(config.openRouterKeyHint()).toBeNull();
  });

  it('takes a key that passed the shape check, and drops the problem it replaced', async () => {
    const config = await bootWith({ OPENROUTER_API_KEY: 'ghp_SECRETSECRETSECRET0123456789' });
    expect(config.openRouterKeyProblem()).not.toBeNull();
    config.useOpenRouterKey('sk-or-v1-0123456789abcdef');
    expect(config.openRouterKey()).toBe('sk-or-v1-0123456789abcdef');
    expect(config.openRouterKeyProblem()).toBeNull();
    expect(config.openRouterKeyHint()).toBe('sk-or-v1-…cdef');
  });
});
