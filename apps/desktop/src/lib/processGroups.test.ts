import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { groupTimeline, isGroupFolded, processSummary, toggleGroupFold } from './processGroups';

let counter = 0;
const id = () => `i${(counter += 1)}`;
const at = '2026-01-01T00:00:00Z';
const user = (text = 'go'): TimelineItem => ({ kind: 'user', id: id(), at, text });
const say = (text = 'hi'): TimelineItem => ({ kind: 'assistant', id: id(), at, text });
const think = (): TimelineItem => ({ kind: 'thinking', id: id(), at, text: '…' });
const tool = (): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name: 'bash', title: 'ls' });
const error = (): TimelineItem => ({ kind: 'error', id: id(), at, text: 'boom' });

const shape = (entries: ReturnType<typeof groupTimeline>) => entries.map((entry) => (entry.kind === 'item' ? entry.item.kind : `process:${entry.items.length}`));
const groups = (entries: ReturnType<typeof groupTimeline>) => entries.flatMap((entry) => (entry.kind === 'process' ? [entry] : []));

describe('groupTimeline', () => {
  it('folds the work before the final answer and keeps the answer visible', () => {
    const entries = groupTimeline([user(), think(), tool(), say('plan'), tool(), say('final')]);
    expect(shape(entries)).toEqual(['user', 'process:4', 'assistant']);
    const group = entries[1];
    expect(group.kind === 'process' && group.notes).toBe(1);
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

describe('step group folding', () => {
  it('starts every group open, the one from an older turn too, at every view density', () => {
    // Density is not an input: quiet and normal hide noise rows, they never fold a step group.
    const [older, newest] = groups(groupTimeline([user(), tool(), say(), user(), tool(), say()]));
    expect(isGroupFolded(older.id, {})).toBe(false);
    expect(isGroupFolded(newest.id, {})).toBe(false);
  });

  it('folds and opens a group on each click, and only the group that was clicked', () => {
    const [first, second] = groups(groupTimeline([user(), tool(), say(), user(), tool(), say()]));
    const clicked = toggleGroupFold(first.id, {});
    expect(isGroupFolded(first.id, clicked)).toBe(true);
    expect(isGroupFolded(second.id, clicked)).toBe(false);
    expect(isGroupFolded(first.id, toggleGroupFold(first.id, clicked))).toBe(false);
  });
});

describe('processSummary', () => {
  it('counts what is inside', () => {
    const [, group] = groupTimeline([user(), tool(), tool(), think(), say('a'), say('b')]);
    expect(group.kind === 'process' && processSummary(group)).toBe('2 tool calls · 1 thought · 1 note');
  });
});

describe('folding by mode', () => {
  it('starts folded only when the fallback says so, and a click wins either way', () => {
    expect(isGroupFolded('g', {}, true)).toBe(true);
    expect(isGroupFolded('g', {})).toBe(false);
    expect(isGroupFolded('g', toggleGroupFold('g', {}, true), true)).toBe(false);
    expect(isGroupFolded('g', toggleGroupFold('g', {}))).toBe(true);
  });
});
