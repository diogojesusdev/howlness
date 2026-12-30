import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { cardAge, cardAgeAgo, sessionCardFacts } from './sessionCard';

const session = (extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 's1', scopeId: 'howlness', title: 'Composer fit', kind: 'work', state: 'idle',
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', cwd: 'C:/repo', costUsd: 0, tokens: 0, ...extra,
});

const at = Date.parse('2026-01-01T12:00:00Z');
const facts = (extra: Partial<SessionSummary> = {}) => sessionCardFacts(session(extra), { workspace: 'howlness', now: at });

describe('sessionCardFacts', () => {
  it('reads the state a reader needs, including a stop that was on purpose', () => {
    expect(facts({ state: 'running' })).toMatchObject({ state: 'Running', tone: 'ok' });
    expect(facts({ state: 'idle' })).toMatchObject({ state: 'Idle', tone: '' });
    expect(facts({ state: 'needs' })).toMatchObject({ state: 'Needs your answer', tone: 'warn' });
    expect(facts({ state: 'running', hasQuestions: true })).toMatchObject({ state: 'Needs your answer', tone: 'warn' });
    expect(facts({ state: 'error' })).toMatchObject({ state: 'Error', tone: 'bad' });
    expect(facts({ state: 'interrupted', stoppedBy: 'user' })).toMatchObject({ state: 'Stopped', tone: 'warn' });
    expect(facts({ state: 'interrupted' })).toMatchObject({ state: 'Interrupted', tone: 'warn' });
    expect(facts({ state: 'interrupted', archivedAt: '2026-01-01T01:00:00Z' })).toMatchObject({ state: 'Archived', tone: '' });
  });

  it('names what the session works with and where', () => {
    const card = facts({
      title: 'Composer fit', emoji: '🧩', model: 'anthropic/claude-sonnet-5.5', thinking: 'high', presetName: 'Default',
      branch: 'howl/composer-fit', worktree: '.worktrees/composer-fit',
    });
    expect(card.title).toBe('Composer fit');
    expect(card.emoji).toBe('🧩');
    expect(card.model).toBe('claude sonnet-5.5 · high');
    expect(card.preset).toBe('Default');
    expect(card.place).toBe('howl/composer-fit');
    expect(card.workspace).toBe('howlness');
    expect(facts({ worktree: '.worktrees/x' }).place).toBe('.worktrees/x');
  });

  it('leaves out what it does not know instead of writing a placeholder', () => {
    const card = facts();
    expect(card.model).toBe('');
    expect(card.preset).toBe('');
    expect(card.place).toBe('');
    expect(card.cost).toBe('');
    expect(card.todos).toBe('');
    expect(card.title).toBe('Composer fit');
  });

  it('shows the spend and the plan progress when it has them', () => {
    expect(facts({ costUsd: 0.0009, todosDone: 2, todosTotal: 5 })).toMatchObject({ cost: 'spent $0.0009', todos: '2/5 todos' });
    expect(facts({ costUsd: 0.42, credits: 3 }).cost).toBe('spent $0.450');
    expect(facts({ todosDone: 0, todosTotal: 3 }).todos).toBe('0/3 todos');
    expect(facts({ costUsd: 0 }).cost).toBe('');
  });

  it('falls back to the folder when no workspace label is given', () => {
    expect(sessionCardFacts(session(), { now: at }).workspace).toBe('C:/repo');
  });

  it('shows a compact age without the "ago" suffix on the rail cards', () => {
    expect(cardAge('2026-01-01T12:00:00Z', at)).toBe('now');
    expect(cardAge('2026-01-01T11:59:30Z', at)).toBe('now');
    expect(cardAge('2026-01-01T11:55:00Z', at)).toBe('5m');
    expect(cardAge('2026-01-01T09:00:00Z', at)).toBe('3h');
    expect(cardAge('2025-12-30T12:00:00Z', at)).toBe('2d');
    expect(cardAge('', at)).toBe('');
    expect(cardAge('2026-01-01T12:00:05Z', at)).toBe('now');
  });

  it('keeps the grammatical "ago" form for the hover card sentence', () => {
    expect(cardAgeAgo('2026-01-01T12:00:00Z', at)).toBe('just now');
    expect(cardAgeAgo('2026-01-01T11:55:00Z', at)).toBe('5m ago');
    expect(cardAgeAgo('2026-01-01T09:00:00Z', at)).toBe('3h ago');
    expect(cardAgeAgo('2025-12-30T12:00:00Z', at)).toBe('2d ago');
    expect(cardAgeAgo('', at)).toBe('');
    expect(facts({ updatedAt: '2026-01-01T11:55:00Z' }).changed).toBe('last changed 5m ago');
    expect(facts({ updatedAt: '2026-01-01T12:00:00Z' }).changed).toBe('last changed just now');
    expect(facts({ updatedAt: '' }).changed).toBe('');
  });
});
