import { describe, expect, it } from 'vitest';
import { defaultCopilotModel } from '../src/copilot/host.js';

describe('the Copilot model a new session starts on', () => {
  const catalog = [{ id: 'auto' }, { id: 'claude-opus-5.5' }, { id: 'claude-sonnet-5.5' }, { id: 'claude-sonnet-5' }];

  it('is Sonnet 5.5 when listed, even when the CLI itself is on auto', () => {
    expect(defaultCopilotModel(catalog, 'auto')).toBe('copilot/claude-sonnet-5.5');
    expect(defaultCopilotModel([{ id: 'claude-sonnet-5-5' }], null)).toBe('copilot/claude-sonnet-5-5');
  });

  it('falls back to the CLI\'s own model, then the first that is not auto', () => {
    const without = catalog.filter((model) => model.id !== 'claude-sonnet-5.5');
    expect(defaultCopilotModel(without, 'claude-opus-5.5')).toBe('copilot/claude-opus-5.5');
    expect(defaultCopilotModel([{ id: 'auto' }, { id: 'gpt-6-sol' }], null)).toBe('copilot/gpt-6-sol');
    expect(defaultCopilotModel([], null)).toBeNull();
  });
});

it('prefers Fusion to Sonnet and the initial CLI model', () => {
  expect(defaultCopilotModel([{ id: 'claude-sonnet-5.5' }, { id: 'fusion' }], 'auto')).toBe('copilot/fusion');
});
