import { describe, expect, it } from 'vitest';
import type { EngineEvent, TimelineItem } from '@howlness/protocol';
import { withoutInternalTurns } from './internalTurns';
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

  it('revises the prompt block in place when a hidden internal turn calls suggest_next_steps again', () => {
    // The new engine carries the earlier block's item id on the internal turn's event: one row, same position.
    const before: TimelineItem[] = [
      { kind: 'user', id: 'u_1', at, text: 'go' },
      { kind: 'assistant', id: 'a_1', at, text: 'Answer.' },
      { kind: 'next', id: 'n_prompt', at, steps: steps('Old') },
      { kind: 'user', id: 'u_internal', at: '2026-12-18T10:41:04.000Z', text: '', from: 'internal' },
      { kind: 'assistant', id: 'a_2', at: '2026-12-18T10:41:05.000Z', text: 'Ack.' },
    ];
    const revised = nextStepsTimelineItem({ type: 'next_steps', sessionId: 's', seq: 8, at: '2026-12-18T10:41:07.000Z', itemId: 'n_prompt', steps: steps('New') });
    const shown = withoutInternalTurns(upsertNextItem(before, revised));
    expect(shown.map((item) => item.id)).toEqual(['u_1', 'a_1', 'n_prompt']);
    expect(shown[2]).toEqual({ kind: 'next', id: 'n_prompt', at: '2026-12-18T10:41:07.000Z', steps: steps('New') });

    // An older engine appended its own item id: the guard still collapses it into the prompt's block.
    const legacy = upsertNextItem(before, nextStepsTimelineItem({ type: 'next_steps', sessionId: 's', seq: 8, at: '2026-12-18T10:41:07.000Z', itemId: 'n_late', steps: steps('New') }));
    const collapsed = withoutInternalTurns(legacy);
    expect(collapsed.map((item) => item.id)).toEqual(['u_1', 'a_1', 'n_prompt']);
    expect(collapsed[2]).toMatchObject({ kind: 'next', steps: steps('New') });
  });
});
