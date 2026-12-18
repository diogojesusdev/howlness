import { describe, expect, it } from 'vitest';
import { settingsTargetBackend } from './settingsTarget';

describe('settingsTargetBackend', () => {
  it('shows the pending backend before Apply, then the saved one', () => {
    expect(settingsTargetBackend({ saved: 'openrouter', pending: 'copilot', copilotOnly: false })).toBe('copilot');
    expect(settingsTargetBackend({ saved: 'openrouter', pending: null, copilotOnly: false })).toBe('openrouter');
  });

  it('always shows Copilot on a Copilot-only install', () => {
    expect(settingsTargetBackend({ saved: 'openrouter', pending: 'deepseek', copilotOnly: true })).toBe('copilot');
  });
});
