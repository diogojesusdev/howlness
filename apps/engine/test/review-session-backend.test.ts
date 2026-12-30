import { describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { reviewSessionPort } from '../src/reviews.js';

const scope: Scope = { id: 'scope_backend', kind: 'folder', label: 'backend', path: 'C:/tmp/backend', addedAt: '2026-12-01T00:00:00Z' };

function portWith(active: 'copilot' | 'openrouter' | 'deepseek', calls: Record<string, unknown>[]) {
  return reviewSessionPort({
    activeBackend: () => active,
    create: async (input: Record<string, unknown>) => {
      calls.push(input);
      return { record: { id: 's_review' } };
    },
  } as never);
}

const request = {
  scope,
  cwd: scope.path ?? 'C:/tmp/backend',
  title: 'Review',
  prompt: 'Go',
  presetId: 'code-reviewer',
  skills: [],
};

describe('a new review session starts on the active backend', () => {
  it('drops a model and Copilot context from another backend but keeps the role and effort', async () => {
    const calls: Record<string, unknown>[] = [];
    await portWith('deepseek', calls).start({
      ...request,
      configuration: {
        presetId: 'code-reviewer',
        model: 'copilot/claude-opus-5.5',
        thinking: 'high',
        contextTier: 'long_context',
      },
    });
    expect(calls[0]).toMatchObject({ kind: 'review', backend: 'deepseek', presetId: 'code-reviewer', thinking: 'high' });
    expect(calls[0]).not.toHaveProperty('model');
    expect(calls[0]).not.toHaveProperty('contextTier');
  });

  it('keeps a model and context that belong to the active backend', async () => {
    const calls: Record<string, unknown>[] = [];
    await portWith('copilot', calls).start({
      ...request,
      configuration: {
        presetId: 'code-reviewer',
        model: 'copilot/claude-opus-5.5',
        thinking: 'high',
        contextTier: 'long_context',
      },
    });
    expect(calls[0]).toMatchObject({
      backend: 'copilot', model: 'copilot/claude-opus-5.5', thinking: 'high', contextTier: 'long_context',
    });
  });

  it('drops a PI model on Copilot and the context tier on PI', async () => {
    const copilotCalls: Record<string, unknown>[] = [];
    await portWith('copilot', copilotCalls).start({
      ...request,
      configuration: { presetId: 'code-reviewer', model: 'anthropic/claude', thinking: 'high', contextTier: 'long_context' },
    });
    expect(copilotCalls[0]).not.toHaveProperty('model');
    expect(copilotCalls[0]).toMatchObject({ backend: 'copilot', contextTier: 'long_context' });

    const piCalls: Record<string, unknown>[] = [];
    await portWith('openrouter', piCalls).start({
      ...request,
      configuration: { presetId: 'code-reviewer', model: 'copilot/claude-opus-5.5', contextTier: 'long_context' },
    });
    expect(piCalls[0]).toMatchObject({ backend: 'openrouter' });
    expect(piCalls[0]).not.toHaveProperty('model');
    expect(piCalls[0]).not.toHaveProperty('contextTier');
  });
});
