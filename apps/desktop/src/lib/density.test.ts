import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { isQuietItem, type Density } from './density';

const at = '2026-01-01T00:00:00Z';
const tool = (name: string, args: unknown = {}, resultText = 'ok'): TimelineItem =>
  ({ kind: 'tool', id: name, at, callId: name, name, title: '', args, resultText, ok: true });
const next: TimelineItem = { kind: 'next', id: 'n', at, steps: [{ label: 'Go', action: { kind: 'send_prompt', prompt: 'go' } }] } as TimelineItem;
const links: TimelineItem = { kind: 'links', id: 'l', at, sessionIds: ['abc'] } as TimelineItem;

describe('isQuietItem', () => {
  it('shows the next steps and the links card at every density', () => {
    for (const density of ['quiet', 'normal', 'verbose'] as Density[]) {
      expect(isQuietItem(next, density)).toBe(false);
      expect(isQuietItem(links, density)).toBe(false);
    }
  });

  it('hides reasoning and successful file reads in quiet and normal, not in verbose', () => {
    const thinking: TimelineItem = { kind: 'thinking', id: 't', at, text: 'hm' };
    for (const density of ['quiet', 'normal'] as Density[]) {
      expect(isQuietItem(thinking, density)).toBe(true);
      expect(isQuietItem(tool('read'), density)).toBe(true);
    }
    expect(isQuietItem(thinking, 'verbose')).toBe(false);
    expect(isQuietItem(tool('read'), 'verbose')).toBe(false);
  });

  it('keeps a session tool, whose card opens the session, even though its name is read-only', () => {
    const read = tool('read_session', { session_id: 'abc-123' });
    expect(isQuietItem(read, 'quiet')).toBe(false);
    expect(isQuietItem(tool('mcp__howlness__read_session_artifacts', { session_id: 'abc-123' }), 'quiet')).toBe(false);
  });
});
