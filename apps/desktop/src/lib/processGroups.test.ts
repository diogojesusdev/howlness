import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { focusView, groupTimeline, leadLine, isGroupFolded, processHeader, processSummary, splitTurn, toggleGroupFold } from './processGroups';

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

describe('splitTurn', () => {
  it('keeps the reply written before a bookkeeping tool call in the answer', () => {
    const book = (name: string): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name, title: name });
    for (const name of ['suggest_next_steps', 'set_session_emoji', 'rename_session', 'mcp__howlness__suggest_next_steps', 'howlness-suggest_next_steps']) {
      const { process, answer } = splitTurn([user(), tool(), say('real answer'), book(name), say('Want me to go on?')]);
      expect(answer.filter((item) => item.kind === 'assistant').map((item) => (item as { text: string }).text)).toEqual(['real answer', 'Want me to go on?']);
      expect(process.map((item) => item.kind)).toEqual(['user', 'tool']);
    }
    expect(splitTurn([user(), say('note'), book('mcp__howlness__message_session'), say('done')]).answer).toHaveLength(1);
    expect(splitTurn([user(), say('note'), book('mcp__other__suggest_next_steps'), say('done')]).answer).toHaveLength(1);
  });

  it('keeps a full reply written before todo_write and next steps in the answer, with the short recap after them', () => {
    const book = (name: string): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name, title: name });
    const { process, answer } = splitTurn([
      user(), think(), say('the full reply'), book('howlness-suggest_next_steps'), book('howlness-todo_write'), say('short recap'),
    ]);
    expect(answer.filter((item) => item.kind === 'assistant').map((item) => (item as { text: string }).text)).toEqual(['the full reply', 'short recap']);
    expect(ids(process)).toEqual(['user', 'thinking']);
  });

  it('shows the reply as the answer while the turn runs once next steps were offered after the last real tool', () => {
    const book = (name: string): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name, title: name });
    const { answer } = splitTurn([user(), tool(), say('the reply'), book('howlness-suggest_next_steps')], true);
    expect(answer.map((item) => item.kind)).toEqual(['assistant', 'tool']);
    // A real tool after the next steps means the agent kept working.
    expect(splitTurn([user(), say('the reply'), book('howlness-suggest_next_steps'), tool(), say('more')], true).answer).toEqual([]);
    expect(splitTurn([user(), tool(), say('the reply'), book('howlness-todo_write')], true).answer).toEqual([]);
  });

  const ids = (items: TimelineItem[]) => items.map((item) => item.kind);

  it('treats the only text of a turn without tools as the answer', () => {
    const { process, answer } = splitTurn([user(), say('hello')]);
    expect(ids(process)).toEqual(['user']);
    expect(ids(answer)).toEqual(['assistant']);
  });

  it('puts text after the last tool call in the answer and everything before it in the process', () => {
    const { process, answer } = splitTurn([user(), think(), tool(), say('final')]);
    expect(ids(process)).toEqual(['user', 'thinking', 'tool']);
    expect(ids(answer)).toEqual(['assistant']);
  });

  it('keeps narration between tools in the process', () => {
    const { process, answer } = splitTurn([user(), say('plan'), tool(), say('next'), tool(), say('done')]);
    expect(ids(process)).toEqual(['user', 'assistant', 'tool', 'assistant', 'tool']);
    expect(ids(answer)).toEqual(['assistant']);
  });

  it('has no answer when the turn stopped on a tool call', () => {
    const { process, answer } = splitTurn([user(), tool(), say('about to run'), tool()]);
    expect(process).toHaveLength(4);
    expect(answer).toEqual([]);
  });

  it('has no answer while the turn runs, even when text follows the latest tool', () => {
    const { process, answer } = splitTurn([user(), tool(), say('now checking')], true);
    expect(process).toHaveLength(3);
    expect(answer).toEqual([]);
  });
});

describe('groupTimeline', () => {
  it('shows next steps after the answer, and not before the turn has ended', () => {
    const next = (): TimelineItem => ({ kind: 'next', id: id(), at, steps: [] });
    const book: TimelineItem = { kind: 'tool', id: id(), at, callId: id(), name: 'suggest_next_steps', title: 'next' };
    expect(shape(groupTimeline([user(), tool(), book, next(), tool(), say('answer'), user('again')])))
      .toEqual(['user', 'process:3', 'assistant', 'next', 'user']);
    expect(shape(groupTimeline([user(), tool(), next(), say('so far')], true))).toEqual(['user', 'process:2']);
  });

  it('folds the work before the final answer and labels the answer that follows work', () => {
    const entries = groupTimeline([user(), think(), tool(), say('plan'), tool(), say('final')]);
    expect(shape(entries)).toEqual(['user', 'process:4', 'assistant']);
    const group = entries[1];
    expect(group.kind === 'process' && group.notes).toBe(1);
    const answer = entries[2];
    expect(answer.kind === 'item' && answer.answer).toEqual({ label: true });
  });

  it('shows the text before a bookkeeping call but folds the thinking and the call around it', () => {
    const book: TimelineItem = { kind: 'tool', id: id(), at, callId: id(), name: 'mcp__howlness__suggest_next_steps', title: 'next' };
    const entries = groupTimeline([user(), tool(), say('| a | b |'), think(), book, think(), say('final')]);
    expect(shape(entries)).toEqual(['user', 'process:1', 'assistant', 'process:3', 'assistant']);
    expect(entries.map((entry) => (entry.kind === 'item' ? entry.answer ?? null : null))).toEqual([null, null, { label: true }, null, { label: false }]);
  });

  it('does not label the answer of a turn that ran no tools', () => {
    const entries = groupTimeline([user(), say('hi')]);
    expect(entries[1].kind === 'item' && entries[1].answer).toEqual({ label: false });
  });

  it('never folds a question, an error or the final answer, and does not reorder around them', () => {
    const entries = groupTimeline([user(), tool(), error(), tool(), think(), say()]);
    expect(shape(entries)).toEqual(['user', 'process:1', 'error', 'process:2', 'assistant']);
  });

  it('spins only on the newest group of a running turn: groups a row ended are done', () => {
    const entries = groupTimeline([user(), tool(), error(), tool()], true);
    const groups = entries.filter((entry) => entry.kind === 'process');
    expect(groups.map((entry) => entry.kind === 'process' && entry.active)).toEqual([false, true]);
    expect(groups.every((entry) => entry.kind === 'process' && entry.live)).toBe(true);
  });

  it('folds all work of a turn that has no answer yet or stopped on a tool', () => {
    expect(shape(groupTimeline([user(), think(), tool()]))).toEqual(['user', 'process:2']);
    expect(shape(groupTimeline([user(), say('x'), tool()]))).toEqual(['user', 'process:2']);
  });

  it('keeps the latest turn entirely in its live process group while it runs', () => {
    const entries = groupTimeline([user(), tool(), say('first'), user(), tool(), say('now')], true);
    expect(shape(entries)).toEqual(['user', 'process:1', 'assistant', 'user', 'process:2']);
    const [older, newest] = groups(entries);
    expect(older.live).toBe(false);
    expect(newest.live).toBe(true);
  });

  it('measures a group from its first step to the answer', () => {
    const t = (ms: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + ms).toISOString();
    const entries = groupTimeline([
      user(), { ...tool(), at: t(1000) }, { ...say('done'), at: t(135_000) },
    ]);
    const [group] = groups(entries);
    expect(group.ms).toBe(134_000);
    expect(processHeader(group)).toBe('Worked for 2m 14s · 1 step');
  });

  it('handles items before the first prompt and an empty timeline', () => {
    expect(shape(groupTimeline([tool(), say()]))).toEqual(['process:1', 'assistant']);
    expect(groupTimeline([])).toEqual([]);
  });
});

describe('step group folding', () => {
  it('starts every group open unless the caller passes a fallback', () => {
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
    const [, group] = groupTimeline([user(), tool(), say('a'), tool(), think(), say('b')]);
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

describe('leadLine', () => {
  it('takes the first sentence, without markup', () => {
    expect(leadLine('**Let me look** at the config first. Then the tests.')).toBe('Let me look at the config first.');
    expect(leadLine('## Plan\nI will read the file.')).toBe('Plan');
  });

  it('cuts a wordy sentence at the limit with an ellipsis, and never returns more than one line', () => {
    const long = leadLine(`${'word '.repeat(80)}end.`);
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith('…')).toBe(true);
    expect(long).not.toContain('\n');
  });

  it('gives nothing for tables and code', () => {
    expect(leadLine('| a | b |\n|---|---|')).toBe('');
    expect(leadLine('```ts\nconst a = 1;\n```')).toBe('');
    expect(leadLine('   ')).toBe('');
  });
});

describe('focusView', () => {
  const book = (name: string): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name, title: name });
  const read = (): TimelineItem => ({ kind: 'tool', id: id(), at, callId: id(), name: 'read', title: 'a.ts' });
  const texts = (items: TimelineItem[]) => items.filter((item) => item.kind === 'assistant').map((item) => (item as { text: string }).text);

  it('keeps all of the answer, including the text before suggest_next_steps, in order', () => {
    const turn = [user(), read(), read(), read(), say('First paragraph.'), say('| a | b |\n|---|---|\n| 1 | 2 |'), say('Where to start.'), book('suggest_next_steps'), say('Ready when you pick one.')];
    const { items } = focusView(turn);
    expect(texts(items)).toEqual(['First paragraph.', '| a | b |\n|---|---|\n| 1 | 2 |', 'Where to start.', 'Ready when you pick one.']);
  });

  it('remembers a one-line lead for the notes before tool calls, and drops them from the thread', () => {
    const first = read();
    const second = read();
    const { items, leads } = focusView([user(), say('Reading the config. Then more words follow.'), first, say('Now the tests.'), second, say('Done: all green.')]);
    expect(texts(items)).toEqual(['Done: all green.']);
    expect(leads.get(first.id)).toBe('Reading the config.');
    // A later note of the same group is remembered too, but a group only ever draws the first one it finds.
    expect(leads.get(second.id)).toBe('Now the tests.');
  });

  it('keeps the last text of a running turn, and of a turn that ended on a tool call', () => {
    expect(texts(focusView([user(), read(), say('Checking now.')], true).items)).toEqual(['Checking now.']);
    expect(texts(focusView([user(), say('About to run it.'), read()]).items)).toEqual(['About to run it.']);
  });
});
