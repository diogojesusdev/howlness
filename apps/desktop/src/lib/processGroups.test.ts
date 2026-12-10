import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { groupTimeline, processSummary } from './processGroups';

let counter = 0;
const id = () => `i${(counter += 1)}`;
const at = '2026-01-01T00:00:00Z';
const user = (text = 'go'): TimelineItem => ({ kind: 'user', id: id(), at, text });
const say = (text = 'hi'): TimelineItem => ({ kind: 'assistant', id: id(), at, text });
const think = (): TimelineItem => ({ kind: 'thinking', id: id(), at, text: '…' });
const tool = (): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name: 'bash', title: 'ls' });
const error = (): TimelineItem => ({ kind: 'error', id: id(), at, text: 'boom' });

const shape = (entries: ReturnType<typeof groupTimeline>) => entries.map((entry) => (entry.kind === 'item' ? entry.item.kind : `process:${entry.items.length}`));

describe('groupTimeline', () => {
  it('folds the work before the final answer and keeps the answer visible', () => {
    const entries = groupTimeline([user(), think(), tool(), say('plan'), tool(), say('final')]);
    expect(shape(entries)).toEqual(['user', 'process:4', 'assistant']);
    const group = entries[1];
    expect(group.kind === 'process' && group.notes).toBe(1);
  });

  it('marks only the last turn as latest', () => {
    const entries = groupTimeline([user(), tool(), say(), user(), tool(), say()]);
    const flags = entries.filter((entry) => entry.kind === 'process').map((entry) => entry.kind === 'process' && entry.latest);
    expect(flags).toEqual([false, true]);
  });

  it('never folds a question, an error or the final answer, and does not reorder around them', () => {
    const entries = groupTimeline([user(), tool(), error(), tool(), think(), say()]);
    expect(shape(entries)).toEqual(['user', 'process:1', 'error', 'process:2', 'assistant']);
  });

  it('folds all work of a turn that has no answer yet', () => {
    expect(shape(groupTimeline([user(), think(), tool()]))).toEqual(['user', 'process:2']);
  });

  it('leaves tool calls that come after the final answer where they are', () => {
    expect(shape(groupTimeline([user(), say(), tool()]))).toEqual(['user', 'assistant', 'tool']);
  });

  it('handles items before the first prompt and an empty timeline', () => {
    expect(shape(groupTimeline([tool(), say()]))).toEqual(['process:1', 'assistant']);
    expect(groupTimeline([])).toEqual([]);
  });
});

describe('processSummary', () => {
  it('counts what is inside', () => {
    const [, group] = groupTimeline([user(), tool(), tool(), think(), say('a'), say('b')]);
    expect(group.kind === 'process' && processSummary(group)).toBe('2 tool calls · 1 thought · 1 note');
  });
});
