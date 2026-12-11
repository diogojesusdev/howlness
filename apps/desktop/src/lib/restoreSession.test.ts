import type { SessionSummary } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { sessionToRestore } from './restoreSession';

const session = (id: string, updatedAt: string): SessionSummary => ({
  id,
  scopeId: 's-1',
  title: id,
  kind: 'work',
  state: 'idle',
  cwd: 'C:\\work',
  backend: 'openrouter',
  branch: null,
  worktree: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt,
  costUsd: 0,
  tokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  contextWindow: null,
  contextTokens: 0,
  compactions: 0,
  lastTurnEndedAt: null,
  lastResult: null,
}) as unknown as SessionSummary;

const sessions = [session('oldest', '2026-01-01T10:00:00.000Z'), session('newest', '2026-01-01T12:00:00.000Z')];

describe('sessionToRestore', () => {
  it('restores the session the user last had open, not the newest one', () => {
    expect(sessionToRestore(sessions, 'oldest')?.id).toBe('oldest');
  });

  it('opens nothing when the remembered session is gone, rather than the newest session', () => {
    expect(sessionToRestore(sessions, 'archived-away')).toBeNull();
  });

  it('opens nothing when the workspace never remembered a session', () => {
    expect(sessionToRestore(sessions, null)).toBeNull();
    expect(sessionToRestore([], null)).toBeNull();
  });
});
