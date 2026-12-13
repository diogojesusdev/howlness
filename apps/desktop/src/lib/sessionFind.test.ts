import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { findMatches, itemSearchText, occurrences, stepIndex } from './sessionFind';

const items: TimelineItem[] = [
  { kind: 'user', id: 'u1', at: '2026-01-01T00:00:00Z', text: 'Find the Router and the router table' },
  { kind: 'assistant', id: 'a1', at: '2026-01-01T00:00:01Z', text: 'The **router** is in `routes.ts`' },
  { kind: 'tool', id: 't1', at: '2026-01-01T00:00:02Z', callId: 'c1', name: 'mcp__srv__lookup', title: 'lookup', args: { command: 'grep router' }, resultText: 'no ROUTER here' },
  { kind: 'config', id: 'cf1', at: '2026-01-01T00:00:03Z', changes: [
    { field: 'effort', from: 'high', to: 'max', applied: true },
    { field: 'mode', from: 'normal', to: 'autopilot', applied: false },
  ] },
];

describe('in-session search', () => {
  it('finds hits regardless of case, without overlaps', () => {
    expect(occurrences('aaaa', 'aa')).toEqual([0, 2]);
    expect(occurrences('Router router', 'ROUTER')).toEqual([0, 7]);
    expect(occurrences('x', '')).toEqual([]);
  });

  it('numbers the hits of each item in reading order', () => {
    const hits = findMatches(items, 'router');
    expect(hits.map((hit) => `${hit.itemId}:${hit.nth}`)).toEqual(['u1:0', 'u1:1', 'a1:0', 't1:0', 't1:1']);
  });

  it('searches what the reader sees, not markdown syntax or the raw tool name', () => {
    expect(findMatches(items, 'routes.ts')).toHaveLength(1);
    expect(findMatches(items, '**')).toHaveLength(0);
    expect(itemSearchText(items[2]!)).toContain('srv · lookup');
  });

  it('finds a setting change in the trace, and says whether it applied', () => {
    expect(itemSearchText(items[3]!)).toContain('effort high → max applied now');
    expect(findMatches(items, 'autopilot')).toHaveLength(1);
    expect(findMatches(items, 'next turn')).toHaveLength(1);
  });

  it('is empty for a blank query', () => {
    expect(findMatches(items, '  ')).toEqual([]);
  });

  it('steps through the hits and wraps around', () => {
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, 1, 0)).toBe(-1);
  });
});
