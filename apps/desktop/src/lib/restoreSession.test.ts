import type { SessionSummary } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { sessionToRestore } from './restoreSession';

const session = (id: string, updatedAt: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({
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
  ...extra,
}) as unknown as SessionSummary;

const at = (hour: number) => `2026-01-01T${String(hour).padStart(2, '0')}:00:00.000Z`;
const workspaceMaster = (updatedAt: string) => session('orch', updatedAt, { kind: 'workspace-master' });

describe('sessionToRestore: the remembered session', () => {
  const sessions = [session('oldest', at(10)), session('newest', at(12)), workspaceMaster(at(11))];

  it('restores the session the user last had open, not the newest or the best-ranked one', () => {
    expect(sessionToRestore(sessions, 'oldest')?.id).toBe('oldest');
  });

  it('opens the ranked fallback when the remembered session is gone', () => {
    expect(sessionToRestore(sessions, 'archived-away')?.id).toBe('orch');
  });

  it('ignores a remembered session that is no longer on offer', () => {
    const archived = session('remembered', at(13), { archivedAt: at(13) });
    expect(sessionToRestore([...sessions, archived], 'remembered')?.id).toBe('orch');
  });
});

describe('sessionToRestore: the ranked fallback', () => {
  it('opens the Workspace Master when the workspace never remembered a session', () => {
    expect(sessionToRestore([session('plain', at(10)), workspaceMaster(at(9))], null)?.id).toBe('orch');
  });

  it('prefers the Workspace Master over an ordinary session and over one it launched', () => {
    const sessions = [
      session('newest-worker', at(13), { launchedBy: 'orch' }),
      session('ordinary', at(12)),
      workspaceMaster(at(8)),
    ];
    expect(sessionToRestore(sessions, null)?.id).toBe('orch');
  });

  it('opens a session waiting on the user before the Workspace Master', () => {
    const sessions = [
      workspaceMaster(at(12)),
      session('needs-me', at(9), { state: 'needs' }),
      session('plain', at(13)),
    ];
    expect(sessionToRestore(sessions, null)?.id).toBe('needs-me');
  });

  it('opens a session with a question open on a running turn before the Workspace Master', () => {
    const sessions = [
      workspaceMaster(at(12)),
      session('asking', at(9), { state: 'running', hasQuestions: true }),
    ];
    expect(sessionToRestore(sessions, null)?.id).toBe('asking');
  });

  it('does not count a question asked of a parent session as waiting on the user', () => {
    const sessions = [
      workspaceMaster(at(8)),
      session('child', at(13), { state: 'needs', launchedBy: 'orch', questionFor: { sessionId: 'orch', title: 'Workspace Master' } }),
    ];
    expect(sessionToRestore(sessions, null)?.id).toBe('orch');
  });

  it('lets a launched session that waits on the user win over the Workspace Master', () => {
    const sessions = [workspaceMaster(at(12)), session('blocked-worker', at(9), { state: 'needs', launchedBy: 'orch' })];
    expect(sessionToRestore(sessions, null)?.id).toBe('blocked-worker');
  });

  it('prefers the most recently updated ordinary session over an older one', () => {
    const sessions = [session('older', at(9)), session('newer', at(11))];
    expect(sessionToRestore(sessions, null)?.id).toBe('newer');
  });

  it('does not pick a session the Workspace Master launched over one the user can call their own', () => {
    const sessions = [session('launched', at(13), { launchedBy: 'orch' }), session('mine', at(9))];
    expect(sessionToRestore(sessions, null)?.id).toBe('mine');
  });

  it('opens a launched session when it is the only one left', () => {
    const sessions = [session('only-worker', at(9), { launchedBy: 'orch' })];
    expect(sessionToRestore(sessions, null)?.id).toBe('only-worker');
  });

  it('treats a Change Master as an ordinary session, not the Workspace Master', () => {
    const master = session('master', at(8), { kind: 'workspace-master', openspec: { change: 'c1', stage: null } });
    const sessions = [session('plain', at(9)), master];
    expect(sessionToRestore(sessions, null)?.id).toBe('plain');
  });
});

describe('sessionToRestore: nothing to open', () => {
  it('returns null for an empty workspace', () => {
    expect(sessionToRestore([], null)).toBeNull();
    expect(sessionToRestore([], 'remembered')).toBeNull();
  });

  it('leaves out archived, temporary, review, child and hook-run sessions', () => {
    const excluded = [
      session('archived', at(13), { archivedAt: at(13) }),
      session('temporary', at(13), { kind: 'temporary' }),
      session('review', at(13), { kind: 'review' }),
      session('child', at(13), { parentId: 'orch' }),
      session('hook', at(13), { hookRun: true }),
    ];
    expect(sessionToRestore(excluded, null)).toBeNull();
    expect(sessionToRestore(excluded, 'archived')).toBeNull();
  });
});
