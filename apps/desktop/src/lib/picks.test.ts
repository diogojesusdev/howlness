import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { picksFromSession } from './picks';

const base = { model: 'copilot/auto', thinking: 'high', contextLimit: null, contextTier: null, mode: 'normal' as const };
const summary = (over: Partial<SessionSummary>) => ({ id: 's1', ...over }) as SessionSummary;

describe('picksFromSession', () => {
  it('shows the model and effort Copilot auto resolved, not the stale ones', () => {
    const next = picksFromSession(base, summary({ model: 'copilot/claude-sonnet-5', thinking: 'medium', contextTier: 'long_context' }));
    expect(next).toMatchObject({ model: 'copilot/claude-sonnet-5', thinking: 'medium', contextTier: 'long_context', mode: 'normal' });
  });

  it('keeps the current picks when the summary has no model or effort', () => {
    const next = picksFromSession(base, summary({}));
    expect(next).toMatchObject({ model: 'copilot/auto', thinking: 'high' });
  });
});
