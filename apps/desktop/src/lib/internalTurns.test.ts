import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { inInternalTurn, withoutInternalTurns } from './internalTurns';

const at = '2026-12-13T10:00:00.000Z';
const user = (id: string, from?: 'internal' | 'app'): TimelineItem => ({ kind: 'user', id, at, text: id, from });
const reply = (id: string): TimelineItem => ({ kind: 'assistant', id, at, text: id });
const tool = (id: string): TimelineItem => ({ kind: 'tool', id, at } as TimelineItem);
const ids = (items: TimelineItem[]) => items.map((item) => item.id);

describe('internal turns', () => {
  it('hides an internal message and the turn it started, up to the next message', () => {
    const items = [user('u1'), reply('a1'), user('nudge', 'internal'), tool('t1'), reply('a2'), user('u2'), reply('a3')];
    expect(ids(withoutInternalTurns(items))).toEqual(['u1', 'a1', 'u2', 'a3']);
  });

  it('keeps what the user must see from that turn, and app reports', () => {
    const next = { kind: 'next', id: 'n', at, steps: [] } as TimelineItem;
    const items = [user('nudge', 'internal'), reply('a'), next, user('report', 'app'), reply('b')];
    expect(ids(withoutInternalTurns(items))).toEqual(['n', 'report', 'b']);
  });

  it('knows when the running turn is an internal one', () => {
    expect(inInternalTurn([user('u'), reply('a'), user('nudge', 'internal'), tool('t')])).toBe(true);
    expect(inInternalTurn([user('nudge', 'internal'), reply('a'), user('u')])).toBe(false);
    expect(inInternalTurn([])).toBe(false);
  });
});
