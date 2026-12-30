import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '@howlness/protocol';
import { defaultSwitchModel, handoffDefaultModel, modelRef, switchTargetOf } from './handoff';

const model = (provider: string, id: string): ModelInfo => ({
  provider, id, name: id, contextWindow: null, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null,
});
const pi = [model('anthropic', 'claude-sonnet-5.5'), model('openai', 'gpt-5')];
const copilot = [model('copilot', 'gpt-5'), model('copilot', 'claude-opus-5.5')];

describe('handoffDefaultModel', () => {
  it('names models the way the engine does', () => {
    expect(modelRef(copilot[1]!)).toBe('copilot/claude-opus-5.5');
  });

  it('starts on the model last used on the target backend', () => {
    const session = { backend: 'openrouter' as const, model: 'anthropic/claude-sonnet-5.5' };
    expect(handoffDefaultModel(copilot, 'copilot', session, 'copilot/claude-opus-5.5')).toBe('copilot/claude-opus-5.5');
  });

  it('never starts on the session own model on its own backend', () => {
    const session = { backend: 'openrouter' as const, model: 'anthropic/claude-sonnet-5.5' };
    expect(handoffDefaultModel(pi, 'openrouter', session, 'anthropic/claude-sonnet-5.5')).toBe('openai/gpt-5');
  });

  it('falls back to the first model, or nothing for a backend that is not ready', () => {
    const session = { backend: 'copilot' as const, model: 'copilot/gpt-5' };
    expect(handoffDefaultModel(pi, 'openrouter', session, 'gone/model')).toBe('anthropic/claude-sonnet-5.5');
    expect(handoffDefaultModel([], 'openrouter', session, null)).toBe('');
  });
});

describe('defaultSwitchModel', () => {
  it('starts on what the target backend last ran, when it still offers it', () => {
    expect(defaultSwitchModel(copilot, 'copilot/claude-opus-5.5')).toBe('copilot/claude-opus-5.5');
  });

  it('falls back to the first model the target backend allows', () => {
    expect(defaultSwitchModel(pi, 'copilot/gone')).toBe('anthropic/claude-sonnet-5.5');
    expect(defaultSwitchModel(pi, null)).toBe('anthropic/claude-sonnet-5.5');
  });

  it('is empty when the target backend offers nothing, so the dialog cannot submit', () => {
    expect(defaultSwitchModel([], 'copilot/gpt-5')).toBe('');
  });
});

describe('switchTargetOf', () => {
  const session = (over: Record<string, unknown> = {}) => ({ kind: 'work' as const, backend: 'openrouter' as const, ...over });

  it('names the app backend when the session runs on another one', () => {
    expect(switchTargetOf(session(), 'copilot')).toEqual({ id: 'copilot', label: 'GitHub Copilot CLI' });
    expect(switchTargetOf(session({ backend: 'copilot' }), 'deepseek')).toEqual({ id: 'deepseek', label: 'DeepSeek (PI)' });
    expect(switchTargetOf(session({ backend: 'deepseek' }), 'openrouter')).toEqual({ id: 'openrouter', label: 'OpenRouter (PI)' });
  });

  it('offers nothing when the session already runs on the app backend', () => {
    expect(switchTargetOf(session({ backend: 'copilot' }), 'copilot')).toBeNull();
    // An old record without a backend ran on OpenRouter (PI).
    expect(switchTargetOf(session({ backend: undefined }), 'openrouter')).toBeNull();
    expect(switchTargetOf(session({ backend: undefined }), 'copilot')).toEqual({ id: 'copilot', label: 'GitHub Copilot CLI' });
    expect(switchTargetOf(session(), null)).toBeNull();
  });

  it('lets the leads move too: the Workspace Master and a Change Master', () => {
    expect(switchTargetOf(session({ kind: 'workspace-master' }), 'copilot')).toEqual({ id: 'copilot', label: 'GitHub Copilot CLI' });
    expect(switchTargetOf(session({ kind: 'workspace-master', openspec: { change: 'add-x', stage: null } }), 'copilot')).toEqual({ id: 'copilot', label: 'GitHub Copilot CLI' });
  });

  it('lets a review move too, beside the leads', () => {
    expect(switchTargetOf(session({ kind: 'review' }), 'copilot')).toEqual({ id: 'copilot', label: 'GitHub Copilot CLI' });
  });

  it('leaves where it was a temporary session, a sub-agent and a hook run', () => {
    expect(switchTargetOf(session({ kind: 'temporary' }), 'copilot')).toBeNull();
    expect(switchTargetOf(session({ parentId: 'p1' }), 'copilot')).toBeNull();
    expect(switchTargetOf(session({ hookRun: true }), 'copilot')).toBeNull();
  });
});
