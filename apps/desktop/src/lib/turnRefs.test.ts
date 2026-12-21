import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { LIVE_TURN } from './related';
import { buildTurnRefs, refsBlocks } from './turnRefs';

const at = '2026-01-01T00:00:00Z';
const user = (id: string): TimelineItem => ({ kind: 'user', id, at, text: 'go' });
const assistant = (id: string, text: string): TimelineItem => ({ kind: 'assistant', id, at, text });
const tool = (id: string, name = 'bash'): TimelineItem => ({ kind: 'tool', id, at, callId: id, name, title: name });
const next = (id: string): TimelineItem => ({ kind: 'next', id, at, steps: [] }) as TimelineItem;
const refs = (title: string, ...lines: string[]): string => ['```howl-refs', `title: ${title}`, ...lines, '```'].join('\n');

describe('refsBlocks', () => {
  it('reads each refs block in order and ignores other blocks', () => {
    const text = `${refs('First', 'file: src/a.ts | A')}\ntext\n${refs('Second', 'file: src/b.ts | B')}`;
    expect(refsBlocks(text).map((block) => block.meta.title)).toEqual(['First', 'Second']);
    expect(refsBlocks('plain **text** only')).toEqual([]);
  });
});

describe('buildTurnRefs', () => {
  it('attaches a refs block written before a tool call and wrap-up reply to the turn\'s last answer item', () => {
    const a1 = assistant('a1', `Comparison posted.\n\n${refs('Files behind this comparison', 'file: src/a.ts | A')}`);
    const items: TimelineItem[] = [
      user('u1'), a1, tool('t1', 'suggest_next_steps'), next('n1'), assistant('a2', 'I posted the comparison above.'),
      user('u2'), assistant('a3', 'Later turn.'),
    ];
    const placed = buildTurnRefs(items);
    expect(placed.has('a1')).toBe(false);
    expect(placed.has('a3')).toBe(false);
    expect(placed.get('a2')).toMatchObject([{ kind: 'refs', meta: { title: 'Files behind this comparison' }, body: 'file: src/a.ts | A' }]);
    expect(placed.has(LIVE_TURN)).toBe(false);
  });

  it('keeps a turn\'s refs blocks in order, lifts them out of folded process replies and dedupes identical blocks', () => {
    const first = refs('Same', 'file: src/a.ts | A');
    const second = refs('Other', 'file: src/b.ts | B');
    const items: TimelineItem[] = [
      user('u1'),
      assistant('a1', `Before the tool.\n${first}`),
      tool('t1', 'bash'),
      assistant('a2', `${first}\nAfter the tool.\n${second}`),
      tool('t2', 'suggest_next_steps'),
      assistant('a3', 'Done.'),
    ];
    const placed = buildTurnRefs(items);
    expect(placed.get('a3')?.map((block) => block.meta.title)).toEqual(['Same', 'Other']);
  });

  it('skips hidden repeated replies and keeps the refs block once', () => {
    const repeatedText = `A full substantive answer about the comparison and its findings.\n${refs('Repeated', 'file: src/a.ts | A')}`;
    const items: TimelineItem[] = [
      user('u1'),
      assistant('a1', repeatedText),
      tool('t1', 'suggest_next_steps'),
      assistant('a2', repeatedText),
      assistant('a3', repeatedText),
    ];
    const placed = buildTurnRefs(items);
    // The later identical replies are hidden; the card is kept once and is never keyed on a hidden reply.
    expect(placed.has('a2')).toBe(false);
    expect(placed.has('a3')).toBe(false);
    const blocks = placed.get(LIVE_TURN) ?? placed.get('a1') ?? [];
    expect(blocks.map((block) => block.meta.title)).toEqual(['Repeated']);
  });

  it('puts the last turn\'s refs at the live bottom while it is running with no answer yet, or when work followed its reply', () => {
    const running: TimelineItem[] = [user('u1'), assistant('a1', `Working note.\n${refs('Files', 'file: src/a.ts | A')}`)];
    expect(buildTurnRefs(running, true).get(LIVE_TURN)?.map((block) => block.meta.title)).toEqual(['Files']);
    const workedAfter: TimelineItem[] = [user('u1'), assistant('a1', `Reply.\n${refs('Files', 'file: src/a.ts | A')}`), tool('t1', 'bash')];
    const placed = buildTurnRefs(workedAfter);
    expect(placed.has('a1')).toBe(false);
    expect(placed.get(LIVE_TURN)?.map((block) => block.meta.title)).toEqual(['Files']);
  });

  it('keeps an earlier turn\'s refs under its last answer even while the next turn runs, and handles a turn with no refs', () => {
    const items: TimelineItem[] = [
      user('u1'),
      assistant('a1', `First answer.\n${refs('First files', 'file: src/a.ts | A')}`),
      user('u2'), tool('t1', 'bash'),
    ];
    const placed = buildTurnRefs(items, true);
    expect(placed.get('a1')?.map((block) => block.meta.title)).toEqual(['First files']);
    expect(placed.has(LIVE_TURN)).toBe(false);
    expect(buildTurnRefs([user('u1'), assistant('a1', 'No refs.')]).size).toBe(0);
  });

  it('understands a refs block with a title line but no --- separator', () => {
    const text = ['```howl-refs', 'title: Files behind this comparison', 'file: src/a.ts | A', '```'].join('\n');
    const placed = buildTurnRefs([user('u1'), assistant('a1', text)]);
    expect(placed.get('a1')).toMatchObject([{ kind: 'refs', meta: { title: 'Files behind this comparison' }, body: 'file: src/a.ts | A' }]);
  });
});
