import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { sessionRefName } from './sessionRef';

const session = (extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 's1', scopeId: 's', title: 'Runbook · Local env · ORG/sprint-config · sprint-127452', kind: 'work', state: 'idle',
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', cwd: '.', costUsd: 0, tokens: 0, ...extra,
});

describe('sessionRefName', () => {
  it('names a stage session by its stage and subject, never its change, inside its own change', () => {
    const runbook = session({ openspec: { change: 'sprint-127452', stage: 'Runbook', subject: 'Local env · ORG/sprint-config' } });
    expect(sessionRefName(runbook, { from: 'sprint-127452' })).toEqual({
      tag: 'Runbook', kind: 'stage', name: 'sprint-config', other: '', text: 'Runbook · sprint-config',
    });
  });

  it('tells apart runs of one stage by their subject, with repo names shortened', () => {
    const names = new Map([['vehicle-planning', 'planning']]);
    const ui = session({ openspec: { change: 'c1', stage: 'Runbook', subject: 'Local env · vehicle-planning-ui' } });
    const agg = session({ openspec: { change: 'c1', stage: 'Runbook', subject: 'Local env · vehicle-planning-aggregator' } });
    expect(sessionRefName(ui, { from: 'c1', names }).name).toBe('planning-ui');
    expect(sessionRefName(agg, { from: 'c1', names }).name).toBe('planning-aggregator');
  });

  it('keeps a stage with no subject as the tag alone', () => {
    const apply = session({ title: 'Apply · c1', openspec: { change: 'c1', stage: 'Apply' } });
    expect(sessionRefName(apply, { from: 'c1' })).toMatchObject({ tag: 'Apply', name: '', text: 'Apply' });
  });

  it('shows the change only when it is not the reader\'s own', () => {
    const runbook = session({ openspec: { change: 'sprint-1', stage: 'Runbook', subject: 'Local env · api' } });
    expect(sessionRefName(runbook, { from: 'sprint-2' })).toMatchObject({ other: 'sprint-1', text: 'Runbook · api · sprint-1' });
    expect(sessionRefName(runbook, { from: null }).other).toBe('sprint-1');
  });

  it('labels a Change Master by its role', () => {
    const master = session({ kind: 'workspace-master', title: 'Change Master · Add x', openspec: { change: 'add-x', stage: null } });
    expect(sessionRefName(master, { from: 'add-x' })).toEqual({ tag: 'Change Master', kind: 'master', name: '', other: '', text: 'Change Master' });
    expect(sessionRefName(master, { from: 'other' }).text).toBe('Change Master · add-x');
  });

  it('leaves an ordinary session, and the Workspace Master, with their title', () => {
    expect(sessionRefName(session({ title: 'Fix the login bug' }))).toEqual({ tag: '', kind: '', name: 'Fix the login bug', other: '', text: 'Fix the login bug' });
    expect(sessionRefName(session({ title: '' })).name).toBe('Untitled session');
    expect(sessionRefName(session({ kind: 'workspace-master', title: 'Workspace Master' })).kind).toBe('');
  });
});
