import type { SessionSummary } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { attentionOf } from './attention';

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope', title: id, kind: 'work', state: 'idle', createdAt: '2026-12-09T10:00:00.000Z', updatedAt: '2026-12-09T10:00:00.000Z', cwd: '/x', costUsd: 0, tokens: 0, ...over,
});

describe('the numbers on the app icon', () => {
  it('counts sessions that ask something, and sessions that finished unread', () => {
    const list = [session('asks', { state: 'needs' }), session('asks-too', { state: 'running', hasQuestions: true }), session('done'), session('read'), session('busy', { state: 'running' })];
    expect(attentionOf(list, (item) => item.id === 'done', 1)).toEqual({ running: 1, waiting: 2, unread: 1 });
  });

  it('leaves out archived sessions and a question another session answers', () => {
    const list = [
      session('old', { state: 'needs', archivedAt: '2026-12-09T11:00:00.000Z' }),
      session('archived-unread', { archivedAt: '2026-12-09T11:00:00.000Z' }),
      session('sub', { state: 'needs', questionFor: 'lead' } as unknown as Partial<SessionSummary>),
    ];
    expect(attentionOf(list, (item) => item.state === 'idle', 0)).toEqual({ running: 0, waiting: 0, unread: 0 });
  });

  it('is empty for nothing', () => {
    expect(attentionOf([], () => true, 0)).toEqual({ running: 0, waiting: 0, unread: 0 });
  });
});
