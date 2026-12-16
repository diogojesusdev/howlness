import type { SessionSummary } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { supersededStageSessions } from './stageSupersede';

const session = (id: string, stage: string | null, createdAt: string, extra: Partial<SessionSummary> = {}) =>
  ({ id, scopeId: 'ws', createdAt, openspec: { change: 'add-login', stage }, ...extra }) as unknown as SessionSummary;

describe('supersededStageSessions', () => {
  it('strikes every older run of a stage and keeps the newest', () => {
    const list = [
      session('old', 'Code review', '2026-01-01T10:00:00Z'),
      session('mid', 'Code review', '2026-01-01T11:00:00Z'),
      session('new', 'Code review', '2026-01-01T12:00:00Z'),
    ];
    expect([...supersededStageSessions(list)].sort()).toEqual(['mid', 'old']);
  });

  it('keeps stages, changes and workspaces apart', () => {
    const list = [
      session('review', 'Code review', '2026-01-01T10:00:00Z'),
      session('apply', 'Apply', '2026-01-01T11:00:00Z'),
      session('other-change', 'Code review', '2026-01-01T12:00:00Z', { openspec: { change: 'fix-cart', stage: 'Code review' } } as Partial<SessionSummary>),
      session('other-ws', 'Code review', '2026-01-01T13:00:00Z', { scopeId: 'other' }),
    ];
    expect(supersededStageSessions(list).size).toBe(0);
  });

  it('ignores sessions with no stage, archived runs and sub-agents', () => {
    const list = [
      session('chat', null, '2026-01-01T10:00:00Z'),
      session('archived', 'Apply', '2026-01-01T11:00:00Z', { archivedAt: '2026-01-02T00:00:00Z' }),
      session('first', 'Apply', '2026-01-01T09:00:00Z'),
      session('worker', 'Apply', '2026-01-01T12:00:00Z', { parentId: 'first' }),
    ];
    expect(supersededStageSessions(list).size).toBe(0);
  });
});
