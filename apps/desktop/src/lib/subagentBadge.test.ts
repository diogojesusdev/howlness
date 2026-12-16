import { describe, expect, it } from 'vitest';
import { subagentBadge } from './subagentBadge';

describe('subagentBadge', () => {
  it('says done only when the sub-agent reported the task complete', () => {
    expect(subagentBadge({ state: 'done', outcome: 'complete' }).text).toBe('done');
  });
  it('does not call a turn that ended without a report done', () => {
    expect(subagentBadge({ state: 'done' }).text).toBe('ended');
    expect(subagentBadge({ state: 'done', outcome: null }).text).toBe('ended');
  });
  it('says what a partial or blocked task was, with the reason in the tooltip', () => {
    const blocked = subagentBadge({ state: 'done', outcome: 'blocked', reason: 'no web_search tool' });
    expect(blocked.text).toBe('blocked');
    expect(blocked.title).toContain('no web_search tool');
    expect(subagentBadge({ state: 'done', outcome: 'partial', reason: 'one source missing' }).text).toBe('partial');
  });
  it('keeps running and failed as they were, whatever an outcome says', () => {
    expect(subagentBadge({ state: 'running' }).text).toBe('running');
    expect(subagentBadge({ state: 'error', outcome: 'complete' }).text).toBe('failed');
  });
});
