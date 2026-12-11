import { describe, expect, it } from 'vitest';
import type { SessionSummary, TimelineItem } from '@howlness/protocol';
import { buildRelated, linksUnderReply, mentionedIds, relatedInfo } from './related';

const session = (id: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 's', title: id, kind: 'work', state: 'idle', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', cwd: '.', costUsd: 0, tokens: 0, ...extra,
});
const user = (id: string, at: string): TimelineItem => ({ kind: 'user', id, at, text: 'go' });
const assistant = (id: string, at: string, text = 'done'): TimelineItem => ({ kind: 'assistant', id, at, text });

describe('buildRelated', () => {
  const self = session('self-session');

  it('puts sessions launched or messaged in a turn under that turn\'s last reply', () => {
    const items = [user('u1', '2026-01-01T10:00:00Z'), assistant('a1', '2026-01-01T10:01:00Z'), assistant('a2', '2026-01-01T10:05:00Z'),
      user('u2', '2026-01-01T11:00:00Z'), assistant('a3', '2026-01-01T11:01:00Z')];
    const sessions = [self,
      session('child-aaaa', { launchedBy: 'self-session', createdAt: '2026-01-01T10:02:00Z' }),
      session('old-bbbbb', { messagedBy: 'self-session', messagedAt: '2026-01-01T11:00:30Z' })];
    const related = buildRelated(items, self, sessions);
    expect(related.get('a2')).toEqual([{ id: 'child-aaaa', relation: 'launched' }]);
    expect(related.get('a3')).toEqual([{ id: 'old-bbbbb', relation: 'messaged' }]);
    expect(related.has('a1')).toBe(false);
  });

  it('finds mentioned and linked sessions, skips archived, sub-agent and other-scope ones', () => {
    const items: TimelineItem[] = [user('u1', '2026-01-01T10:00:00Z'),
      assistant('a1', '2026-01-01T10:01:00Z', 'See howlness://session/mention-1 and also linked-22 and archived-3 and other-44 and sub-5555'),
      { kind: 'links', id: 'l1', at: '2026-01-01T10:02:00Z', sessionIds: ['linked-22'] }];
    const sessions = [self, session('mention-1'), session('linked-22'),
      session('archived-3', { archivedAt: '2026-01-01T09:00:00Z' }), session('other-44', { scopeId: 'x' }), session('sub-5555', { parentId: 'self-session' })];
    expect(buildRelated(items, self, sessions).get('a1')).toEqual([
      { id: 'linked-22', relation: 'linked' },
      { id: 'mention-1', relation: 'mentioned' },
    ]);
  });

  it('shows a links item under the turn\'s last reply, even when an intermediate note follows it', () => {
    const items: TimelineItem[] = [user('u1', '2026-01-01T10:00:00Z'),
      assistant('a1', '2026-01-01T10:01:00Z', 'Started it.'),
      { kind: 'links', id: 'l1', at: '2026-01-01T10:02:00Z', sessionIds: ['child-aaaa'] },
      assistant('a2', '2026-01-01T10:03:00Z', 'Waiting on that session.')];
    const sessions = [self, session('child-aaaa', { launchedBy: 'self-session', createdAt: '2026-01-01T10:00:30Z' })];
    expect(buildRelated(items, self, sessions).get('a2')).toEqual([{ id: 'child-aaaa', relation: 'launched' }]);
  });

  it('reads session mentions written either way', () => {
    expect(mentionedIds('[that session](howlness:session/mention-1)', [])).toEqual(['mention-1']);
    expect(mentionedIds('howlness://session/mention-1', [])).toEqual(['mention-1']);
    expect(mentionedIds('[a file](howlness:file/src/a.ts#L1)', [])).toEqual([]);
  });

  it('does not match an id inside a longer word', () => {
    expect(mentionedIds('xsession-12345 and session-12345y', ['session-12345'])).toEqual([]);
    expect(mentionedIds('(session-12345).', ['session-12345'])).toEqual(['session-12345']);
  });
});

describe('linksUnderReply', () => {
  const links = (id: string, at: string, ...sessionIds: string[]): TimelineItem => ({ kind: 'links', id, at, sessionIds });

  it('leaves the row to a links item whose turn has a reply after it, and keeps a trailing one', () => {
    const items: TimelineItem[] = [user('u1', '2026-01-01T10:00:00Z'), links('l1', '2026-01-01T10:01:00Z', 's1'),
      assistant('a1', '2026-01-01T10:02:00Z'), user('u2', '2026-01-01T11:00:00Z'), links('l2', '2026-01-01T11:01:00Z', 's2')];
    expect([...linksUnderReply(items)]).toEqual(['l1']);
  });

  it('does not reach into the next turn for a reply', () => {
    const items: TimelineItem[] = [user('u1', '2026-01-01T10:00:00Z'), links('l1', '2026-01-01T10:01:00Z', 's1'),
      user('u2', '2026-01-01T11:00:00Z'), assistant('a2', '2026-01-01T11:01:00Z')];
    expect(linksUnderReply(items).size).toBe(0);
  });
});

describe('relatedInfo', () => {
  it('summarises state, change, progress and result without backend, model or branch', () => {
    const info = relatedInfo(session('a', {
      state: 'idle', backend: 'copilot', model: 'claude-sonnet-5.5', branch: 'howl/add-x', openspec: { change: 'add-x', stage: 'apply' },
      todosDone: 2, todosTotal: 5, lastResult: 'All  green\nnow', lastTurnEndedAt: '2026-01-02T00:00:00Z',
    }));
    expect(info).toMatchObject({ state: 'idle', stateLabel: 'Idle', where: 'add-x · apply', progress: '2/5 todos', result: 'All green now' });
    expect(info).not.toHaveProperty('engine');
    expect(Object.values(info)).not.toContain('howl/add-x');
    expect(relatedInfo(session('b', { state: 'interrupted', branch: 'howl/x' }))).toMatchObject({ stateLabel: 'Stopped', state: 'error', where: '' });
    expect(relatedInfo(session('c', { state: 'running', lastResult: 'x' })).result).toBe('');
  });
});
