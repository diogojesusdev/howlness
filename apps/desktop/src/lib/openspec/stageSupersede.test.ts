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

  it('keeps runs of one stage with different subjects apart, and strikes only an older run of the same subject', () => {
    const runbook = (id: string, subject: string, createdAt: string) =>
      session(id, 'Runbook', createdAt, { openspec: { change: 'add-login', stage: 'Runbook', subject } } as Partial<SessionSummary>);
    const list = [
      runbook('local-ui-old', 'Local env · planning-ui', '2026-01-01T10:00:00Z'),
      runbook('local-ui-new', 'Local env · planning-ui', '2026-01-01T12:00:00Z'),
      runbook('local-api', 'Local env · api', '2026-01-01T11:00:00Z'),
      runbook('k8s-ui', 'K8s env · planning-ui', '2026-01-01T13:00:00Z'),
    ];
    expect([...supersededStageSessions(list)]).toEqual(['local-ui-old']);
  });

  it('does not let a subject-less run replace a named one, or the other way round', () => {
    const plain = session('local-env-stage', 'Local env', '2026-01-01T10:00:00Z');
    const draft = session('link-draft', 'Local env', '2026-01-01T12:00:00Z', { openspec: { change: 'add-login', stage: 'Local env', subject: 'web → api' } } as Partial<SessionSummary>);
    expect(supersededStageSessions([plain, draft]).size).toBe(0);
    const newer = session('local-env-stage-2', 'Local env', '2026-01-01T13:00:00Z');
    expect([...supersededStageSessions([plain, draft, newer])]).toEqual(['local-env-stage']);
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
