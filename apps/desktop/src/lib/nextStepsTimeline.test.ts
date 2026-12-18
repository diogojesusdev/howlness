import { describe, expect, it } from 'vitest';
import type { EngineEvent, TimelineItem } from '@howlness/protocol';
import { nextStepsTimelineItem, upsertNextItem, type NextStepsEvent } from './nextStepsTimeline';

const steps = (label: string) => [{ label, prompt: label, action: { kind: 'send_prompt' as const, prompt: label } }];
const at = '2026-12-18T10:41:03.000Z';

describe('next steps timeline items', () => {
  it('uses the engine item id when the event carries one, and the old seq-derived id otherwise', () => {
    const withId = { type: 'next_steps', sessionId: 's', seq: 7, at, itemId: 'n_engine', steps: steps('One') } satisfies NextStepsEvent;
    expect(nextStepsTimelineItem(withId)).toEqual({ kind: 'next', id: 'n_engine', at, steps: steps('One') });
    const old = { type: 'next_steps', sessionId: 's', seq: 7, at, steps: steps('One') } satisfies EngineEvent & { type: 'next_steps' };
    expect(nextStepsTimelineItem(old)).toEqual({ kind: 'next', id: 'n_7', at, steps: steps('One') });
  });

  it('replaces that item in place when it already exists, and appends it otherwise', () => {
    const before: TimelineItem[] = [
      { kind: 'assistant', id: 'a_1', at, text: 'Three thousand characters of answer.' },
      { kind: 'next', id: 'n_engine', at, steps: steps('Old') },
      { kind: 'assistant', id: 'a_2', at, text: 'A short follow-up.' },
    ];
    const revised = nextStepsTimelineItem({ type: 'next_steps', sessionId: 's', seq: 8, at: '2026-12-18T10:41:07.000Z', itemId: 'n_engine', steps: steps('New') });
    const replaced = upsertNextItem(before, revised);
    expect(replaced.map((item) => item.id)).toEqual(['a_1', 'n_engine', 'a_2']);
    expect(replaced[1]).toEqual({ kind: 'next', id: 'n_engine', at: '2026-12-18T10:41:07.000Z', steps: steps('New') });

    const appended = upsertNextItem(replaced, nextStepsTimelineItem({ type: 'next_steps', sessionId: 's', seq: 9, at, itemId: 'n_other', steps: steps('Next turn') }));
    expect(appended.map((item) => item.id)).toEqual(['a_1', 'n_engine', 'a_2', 'n_other']);
  });
});
