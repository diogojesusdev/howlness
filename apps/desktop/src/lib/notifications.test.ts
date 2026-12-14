import { describe, expect, it } from 'vitest';
import type { MessageSender, TimelineItem } from '@howlness/protocol';
import { groupNotifications, inNotificationTurn, isQuietReply } from './notifications';

const at = '2026-12-13T10:00:00.000Z';
const sender = (id: string): MessageSender => ({ sessionId: id, title: `Session ${id}` });
const report = (id: string, from = 's1'): TimelineItem => ({ kind: 'user', id, at, text: `howlness: The session "${from}" finished its turn.`, from: 'app', sender: sender(from) });
const user = (id: string): TimelineItem => ({ kind: 'user', id, at, text: id });
const handoff = (id: string): TimelineItem => ({ kind: 'user', id, at, text: 'Continue the work', from: 'app', sender: sender('old') });
const reply = (id: string, text = id): TimelineItem => ({ kind: 'assistant', id, at, text });
const tool = (id: string): TimelineItem => ({ kind: 'tool', id, at } as TimelineItem);
const think = (id: string): TimelineItem => ({ kind: 'thinking', id, at, text: id });
const next = (id: string): TimelineItem => ({ kind: 'next', id, at, steps: [] } as TimelineItem);
const ids = (items: TimelineItem[]) => items.map((item) => item.id);

describe('notification folding', () => {
  it('recognises the quiet reply however the model punctuates it', () => {
    for (const text of ['NO_REPLY', ' `NO_REPLY`. ', '**no_reply**']) expect(isQuietReply(text)).toBe(true);
    expect(isQuietReply('NO_REPLY, but the build failed')).toBe(false);
  });

  it('folds consecutive quiet notifications into one head and hides their work', () => {
    const items = [user('u'), reply('a'), report('r1'), tool('t1'), reply('q1', 'NO_REPLY'), report('r2', 's2'), tool('t2'), reply('q2', 'NO_REPLY')];
    const { items: out, groups } = groupNotifications(items);
    expect(ids(out)).toEqual(['u', 'a', 'r1']);
    expect(groups.get('r1')?.count).toBe(2);
    expect(groups.get('r1')?.senders.map((entry) => entry.sessionId)).toEqual(['s1', 's2']);
  });

  it('keeps each notification of a group with the work it started, for the opened head to show', () => {
    const items = [report('r1'), think('k1'), tool('t1'), reply('q1', 'NO_REPLY'), report('r2'), reply('q2', 'NO_REPLY')];
    const turns = groupNotifications(items).groups.get('r1')!.turns;
    expect(turns.map((turn) => [turn.notice.id, ids(turn.work)])).toEqual([['r1', ['k1', 't1', 'q1']], ['r2', ['q2']]]);
  });

  it('leaves out of the work what the thread already shows', () => {
    const items = [report('r1'), think('k1'), reply('a', 'The build failed.'), next('n')];
    expect(ids(groupNotifications(items).groups.get('r1')!.turns[0]!.work)).toEqual(['k1']);
  });

  it('keeps the reply and next steps of a notification the agent had something to say about', () => {
    const items = [report('r1'), tool('t1'), reply('a', 'The build failed.'), next('n')];
    const { items: out, groups } = groupNotifications(items);
    expect(ids(out)).toEqual(['r1', 'a', 'n']);
    expect(groups.get('r1')?.count).toBe(1);
  });

  it('does not merge a loud notification into the quiet ones around it', () => {
    const items = [report('r1'), reply('q1', 'NO_REPLY'), report('r2'), reply('a', 'Failed.'), report('r3'), reply('q3', 'NO_REPLY')];
    const { items: out, groups } = groupNotifications(items);
    expect(ids(out)).toEqual(['r1', 'r2', 'a', 'r3']);
    expect([...groups.keys()]).toEqual(['r1', 'r2', 'r3']);
  });

  it('ignores narration between tool calls and judges the closing reply', () => {
    const items = [report('r1'), reply('n1', 'Let me check the diff.'), tool('t1'), reply('q1', 'NO_REPLY')];
    expect(ids(groupNotifications(items).items)).toEqual(['r1']);
  });

  it('does not show a turn that is still running before it has finished', () => {
    const items = [report('r1'), reply('n1', 'Looking at it.'), tool('t1')];
    expect(ids(groupNotifications(items, true).items)).toEqual(['r1']);
    expect(ids(groupNotifications(items, false).items)).toEqual(['r1', 'n1']);
  });

  it('leaves the user\'s messages and handoffs alone', () => {
    const items = [user('u'), reply('a'), handoff('h'), reply('b')];
    expect(groupNotifications(items).items).toBe(items);
  });

  it('knows when the running turn answers a notification', () => {
    expect(inNotificationTurn([user('u'), reply('a'), report('r'), tool('t')])).toBe(true);
    expect(inNotificationTurn([report('r'), reply('a'), user('u')])).toBe(false);
    expect(inNotificationTurn([])).toBe(false);
  });
});
