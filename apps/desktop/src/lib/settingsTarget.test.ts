import { describe, expect, it } from 'vitest';
import { settingsTargetBackend } from './settingsTarget';

describe('settingsTargetBackend', () => {
  it('shows the saved backend, which the radio switches immediately', () => {
    expect(settingsTargetBackend({ saved: 'copilot', copilotOnly: false })).toBe('copilot');
    expect(settingsTargetBackend({ saved: 'openrouter', copilotOnly: false })).toBe('openrouter');
  });

  it('always shows Copilot on a Copilot-only install', () => {
    expect(settingsTargetBackend({ saved: 'deepseek', copilotOnly: true })).toBe('copilot');
  });
});
