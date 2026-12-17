import { describe, expect, it, vi } from 'vitest';
import { selectHookModel } from '../src/features/hooks/model.js';

describe('hook model routing', () => {
  it('uses Copilot for auto', async () => {
    const pick = vi.fn(async () => ({ backend: 'copilot' as const, ref: 'copilot/haiku' }));
    await expect(selectHookModel('auto', 'copilot', pick))
      .resolves.toEqual({ backend: 'copilot', ref: 'copilot/haiku' });
    expect(pick).toHaveBeenCalledExactlyOnceWith('copilot');
  });

  it('does not fall back to OpenRouter when Copilot is unavailable', async () => {
    const pick = vi.fn(async () => null);
    await expect(selectHookModel('auto', 'copilot', pick)).resolves.toBeNull();
    expect(pick).toHaveBeenCalledExactlyOnceWith('copilot');
  });

  it('rejects explicit non-Copilot models for Copilot sessions', async () => {
    const pick = vi.fn();
    await expect(selectHookModel('openrouter/anthropic/claude', 'copilot', pick))
      .rejects.toThrow('Choose a Copilot model or auto');
    expect(pick).not.toHaveBeenCalled();
    await expect(selectHookModel('copilot/haiku', 'copilot', pick))
      .resolves.toEqual({ backend: 'copilot', ref: 'copilot/haiku' });
  });

  it('keeps OpenRouter routing for OpenRouter sessions', async () => {
    const pick = vi.fn(async () => ({ backend: 'openrouter' as const, ref: 'openrouter/example' }));
    await expect(selectHookModel('auto', 'openrouter', pick))
      .resolves.toEqual({ backend: 'openrouter', ref: 'openrouter/example' });
    expect(pick).toHaveBeenCalledExactlyOnceWith('openrouter');
  });

  it('routes an explicit DeepSeek model to the DeepSeek backend, on a DeepSeek session too', async () => {
    const pick = vi.fn();
    await expect(selectHookModel('deepseek/deepseek-flash', 'deepseek', pick))
      .resolves.toEqual({ backend: 'deepseek', ref: 'deepseek/deepseek-flash' });
    await expect(selectHookModel('deepseek/deepseek-v4-pro', 'openrouter', pick))
      .resolves.toEqual({ backend: 'deepseek', ref: 'deepseek/deepseek-v4-pro' });
    expect(pick).not.toHaveBeenCalled();
  });

  it('prefers the DeepSeek session\'s own backend for auto, then OpenRouter', async () => {
    const pick = vi.fn(async (backend: string) => backend === 'openrouter'
      ? { backend: 'openrouter' as const, ref: 'openrouter/example' }
      : null);
    await expect(selectHookModel('auto', 'deepseek', pick))
      .resolves.toEqual({ backend: 'openrouter', ref: 'openrouter/example' });
    expect(pick.mock.calls.map((call) => call[0])).toEqual(['deepseek', 'openrouter']);
  });
});
