import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { inInternalTurn, internalTurnActivity, withoutInternalTurns } from './internalTurns';

const at = '2026-12-13T10:00:00.000Z';
const user = (id: string, from?: 'internal' | 'app'): TimelineItem => ({ kind: 'user', id, at, text: id, from });
const reply = (id: string): TimelineItem => ({ kind: 'assistant', id, at, text: id });
const tool = (id: string): TimelineItem => ({ kind: 'tool', id, at } as TimelineItem);
const next = (id: string, label: string, time = at): TimelineItem => ({
  kind: 'next',
  id,
  at: time,
  steps: [{ label, hint: label, prompt: label, action: { kind: 'send_prompt', prompt: label } }],
});
const ids = (items: TimelineItem[]) => items.map((item) => item.id);

const capabilityCard = (id: string): TimelineItem => ({
  kind: 'next',
  id,
  at,
  steps: [{ label: 'Turn on demo', hint: 'Enables the skill.', prompt: 'Asked by the agent', action: { kind: 'capability', target: 'skill', name: 'demo', state: 'on' } }],
});

describe('internal turns', () => {
  it('hides an internal message and the turn it started, up to the next message', () => {
    const items = [user('u1'), reply('a1'), user('nudge', 'internal'), tool('t1'), reply('a2'), user('u2'), reply('a3')];
    expect(ids(withoutInternalTurns(items))).toEqual(['u1', 'a1', 'u2', 'a3']);
  });

  it('keeps what the user must see from that turn, and app reports', () => {
    const items = [user('nudge', 'internal'), reply('a'), next('n', 'One'), user('report', 'app'), reply('b')];
    expect(ids(withoutInternalTurns(items))).toEqual(['n', 'report', 'b']);
  });

  it('collapses a hidden turn\'s next steps into the block the user already saw, last call wins in that position', () => {
    const later = '2026-12-13T10:02:00.000Z';
    const items = [
      user('u1'), reply('a1'), next('n1', 'First pick'),
      user('nudge', 'internal'), reply('a2'), next('n2', 'Revised pick', later),
      user('nudge2', 'internal'), reply('a3'), next('n3', 'Final pick', '2026-12-13T10:03:00.000Z'),
    ];
    const out = withoutInternalTurns(items);
    expect(ids(out)).toEqual(['u1', 'a1', 'n1']);
    expect(out[2]).toMatchObject({ kind: 'next', id: 'n1', at: '2026-12-13T10:03:00.000Z' });
    expect(out[2]!.kind === 'next' && out[2]!.steps.map((step) => step.label)).toEqual(['Final pick']);
  });

  it('shows next steps that only a hidden turn offered, and revises them on a later hidden turn', () => {
    const items = [
      user('u1'), reply('a1'),
      user('nudge', 'internal'), reply('a2'), next('n2', 'From internal'),
      user('nudge2', 'internal'), next('n3', 'From internal again'),
    ];
    const out = withoutInternalTurns(items);
    expect(ids(out)).toEqual(['u1', 'a1', 'n2']);
    expect(out[2]!.kind === 'next' && out[2]!.steps.map((step) => step.label)).toEqual(['From internal again']);
  });

  it('starts a fresh block on a new message from outside the app', () => {
    const items = [
      user('u1'), reply('a1'), next('n1', 'Old prompt pick'),
      user('nudge', 'internal'), next('n2', 'Revised old pick'),
      user('u2'), reply('a2'), next('n3', 'New prompt pick'),
    ];
    const out = withoutInternalTurns(items);
    expect(ids(out)).toEqual(['u1', 'a1', 'n1', 'u2', 'a2', 'n3']);
    expect(out[2]!.kind === 'next' && out[2]!.steps.map((step) => step.label)).toEqual(['Revised old pick']);
    expect(out[5]!.kind === 'next' && out[5]!.steps.map((step) => step.label)).toEqual(['New prompt pick']);
  });

  it('does not let a hidden turn overwrite a capability card', () => {
    const items = [user('u1'), reply('a1'), capabilityCard('card'), user('nudge', 'internal'), next('n2', 'Steps')];
    const out = withoutInternalTurns(items);
    expect(ids(out)).toEqual(['u1', 'a1', 'card', 'n2']);
    expect(out[2]).toMatchObject({ kind: 'next', id: 'card' });
    expect(out[2]!.kind === 'next' && out[2]!.steps[0]!.action?.kind).toBe('capability');
  });

  it('keeps the mark of a compaction that came during or after a hidden turn', () => {
    const compaction: TimelineItem = { kind: 'compaction', id: 'c1', at: '2026-12-13T10:06:00.000Z' };
    expect(ids(withoutInternalTurns([user('u'), reply('a'), user('nudge', 'internal'), tool('t'), compaction]))).toEqual(['u', 'a', 'c1']);
  });

  it('knows when the running turn is an internal one', () => {
    expect(inInternalTurn([user('u'), reply('a'), user('nudge', 'internal'), tool('t')])).toBe(true);
    expect(inInternalTurn([user('nudge', 'internal'), reply('a'), user('u')])).toBe(false);
    expect(inInternalTurn([])).toBe(false);
  });

  it('names what a running internal turn is doing, and when it started', () => {
    const started = '2026-12-13T10:05:00.000Z';
    const plan: TimelineItem = { kind: 'user', id: 'plan', at: started, text: '', from: 'internal' };
    expect(internalTurnActivity([user('u'), reply('a'), plan, tool('t')])).toEqual({ label: 'Checking the plan', since: started });
    expect(internalTurnActivity([user('u'), user('nudge', 'internal')])).toMatchObject({ label: 'Finishing up' });
  });

  it('names nothing when the running turn is the user\'s', () => {
    expect(internalTurnActivity([user('nudge', 'internal'), reply('a'), user('u')])).toBeNull();
    expect(internalTurnActivity([])).toBeNull();
  });
});
