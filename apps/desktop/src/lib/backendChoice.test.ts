import { describe, expect, it } from 'vitest';
import { availableBackends } from './backendChoice';

describe('the backends an edition offers', () => {
  it('offers both PI backends and the Copilot CLI in the full edition', () => {
    expect(availableBackends(false)).toEqual(['openrouter', 'deepseek', 'copilot']);
  });

  it('offers only the Copilot CLI in the Copilot-only edition', () => {
    expect(availableBackends(true)).toEqual(['copilot']);
  });
});
