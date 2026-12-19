import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { notifyTitle } from './notifyText';
import { needsByChange } from './openspec/needs';

const session = (input: Partial<SessionSummary> & { id: string }): SessionSummary => ({
  scopeId: 'scope_a', title: input.id, kind: 'work', state: 'idle', createdAt: '2026-12-08T09:00:00Z', updatedAt: '2026-12-08T09:00:00Z',
  cwd: '.', costUsd: 0, tokens: 0, ...input,
} as SessionSummary);

describe('notifyTitle', () => {
  it('names the change and the stage of a tagged session', () => {
    const review = session({ id: 's1', openspec: { change: 'harden-auth', stage: 'Review' } });
    expect(notifyTitle('question', review)).toBe('howlness — harden-auth · Review needs you');
    expect(notifyTitle('approval', review)).toBe('howlness — harden-auth · Review needs you');
    expect(notifyTitle('finished', review)).toBe('howlness — harden-auth · Review finished');
  });

  it('calls a Change Master by its role, the Workspace Master by its own, and a stage-less session by its change', () => {
    expect(notifyTitle('question', session({ id: 'o', kind: 'workspace-master', openspec: { change: 'harden-auth', stage: null } }))).toBe('howlness — harden-auth · Change Master needs you');
    expect(notifyTitle('finished', session({ id: 'x', kind: 'workspace-master' }))).toBe('howlness — Workspace Master finished');
    expect(notifyTitle('finished', session({ id: 'w', openspec: { change: 'harden-auth', stage: null } }))).toBe('howlness — harden-auth finished');
  });

  it('keeps the generic titles for untagged or unknown sessions', () => {
    expect(notifyTitle('question', session({ id: 'p' }))).toBe('howlness — question for you');
    expect(notifyTitle('secret', session({ id: 'p' }))).toBe('howlness — secret needed');
    expect(notifyTitle('secret', session({ id: 's1', openspec: { change: 'harden-auth', stage: 'Review' } }))).toBe('howlness — harden-auth · Review needs you');
    expect(notifyTitle('approval', null)).toBe('howlness — approval needed');
    expect(notifyTitle('finished', undefined)).toBe('howlness — turn finished');
  });

  it('says how many questions a batch asks, in one notification', () => {
    expect(notifyTitle('question', session({ id: 'p' }), 3)).toBe('howlness — 3 questions for you');
    expect(notifyTitle('question', session({ id: 's1', openspec: { change: 'harden-auth', stage: 'Review' } }), 2))
      .toBe('howlness — harden-auth · Review · 2 questions');
    // The count only changes a question title; the other kinds are one event each.
    expect(notifyTitle('approval', session({ id: 'p' }), 3)).toBe('howlness — approval needed');
    expect(notifyTitle('question', session({ id: 'p' }), 1)).toBe('howlness — question for you');
  });
});

describe('needsByChange', () => {
  it('counts live sessions of each change that wait for the user, in one folder', () => {
    const sessions = [
      session({ id: 'a', state: 'needs', openspec: { change: 'harden-auth', stage: 'Review' } }),
      session({ id: 'b', state: 'running', hasQuestions: true, openspec: { change: 'harden-auth', stage: null }, kind: 'workspace-master' }),
      session({ id: 'c', state: 'running', openspec: { change: 'add-dark-mode', stage: 'Apply' } }),
      session({ id: 'd', state: 'needs', archivedAt: '2026-12-08T10:00:00Z', openspec: { change: 'add-dark-mode', stage: 'Apply' } }),
      session({ id: 'e', state: 'needs' }),
      session({ id: 'f', state: 'needs', scopeId: 'scope_b', openspec: { change: 'harden-auth', stage: 'Apply' } }),
    ];
    expect([...needsByChange(sessions, 'scope_a')]).toEqual([['harden-auth', 2]]);
  });
});
