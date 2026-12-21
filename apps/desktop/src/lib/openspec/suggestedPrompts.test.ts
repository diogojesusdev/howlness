import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ChangeDetail, ChangeSummary, ChecksReport, SessionSummary, StageAction } from '@howlness/protocol';
import { changeMasterAskList, changeMasterSuggestions, MAX_SUGGESTIONS, workspaceMasterSuggestions } from './suggestedPrompts';

function makeAction(overrides: Partial<StageAction> & { name: string }): StageAction {
  return {
    step: 'Apply',
    kind: 'run',
    icon: '▶',
    enabled: false,
    waitText: null,
    running: null,
    lastRun: null,
    followUp: null,
    ...overrides,
  };
}

function makeDetail(overrides: Partial<ChangeDetail> = {}): ChangeDetail {
  return {
    id: 'desk-201',
    name: 'DESK-201',
    title: 'Add export button',
    archived: false,
    archivedOn: null,
    path: 'openspec/changes/desk-201',
    step: 'Apply',
    stepIndex: 1,
    label: 'Ready to apply',
    tasks: { done: 0, total: 12 },
    review: { verdict: 'APPROVE', changesApplied: 'n/a', passed: true },
    modifiedAt: '2026-01-01T00:00:00Z',
    reviewGate: null,
    reviewOverride: false,
    taskList: null,
    documents: [],
    deltas: [],
    artifacts: [
      { id: 'proposal', generates: 'proposal.md', present: true, paths: ['proposal.md'] },
      { id: 'design', generates: 'design.md', present: true, paths: ['design.md'] },
      { id: 'tasks', generates: 'tasks.md', present: true, paths: ['tasks.md'], done: 0, total: 12 },
    ],
    actions: [
      makeAction({ name: 'Propose', step: 'Propose', enabled: true }),
      makeAction({ name: 'Review', step: 'Propose', enabled: true }),
      makeAction({ name: 'Apply', step: 'Apply', enabled: true }),
      makeAction({ name: 'Archive', step: 'Archive', enabled: false }),
    ],
    next: { name: 'Apply', text: 'Apply', enabled: true, waitText: null },
    activity: [],
    sessions: [],
    ...overrides,
  };
}

function makeSession(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id: 'sess-1',
    scopeId: 'scope-1',
    title: 'Apply · DESK-201',
    kind: 'work',
    state: 'idle',
    cwd: '/tmp/work',
    model: 'mock',
    thinking: 'off',
    costUsd: 0,
    tokens: 0,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeChangeSummary(overrides: Partial<ChangeSummary> = {}): ChangeSummary {
  return {
    id: 'desk-201',
    name: 'DESK-201',
    title: 'Add export button',
    archived: false,
    archivedOn: null,
    path: 'openspec/changes/desk-201',
    step: 'Apply',
    stepIndex: 1,
    label: 'Ready to apply',
    tasks: { done: 0, total: 12 },
    review: { verdict: 'APPROVE', changesApplied: 'n/a', passed: true },
    modifiedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeChecks(kinds: Array<{ name: string; kind: 'never' | 'stale' | 'fresh'; enabled?: boolean; running?: boolean }>): ChecksReport {
  return {
    change: 'desk-201',
    order: kinds.map((item) => item.name),
    code: [],
    queued: [],
    checks: kinds.map((item) => ({
      name: item.name,
      icon: '🔍',
      enabled: item.enabled ?? true,
      waitText: null,
      running: item.running ? { sessionId: 'run-1', title: item.name, state: 'running' as const } : null,
      run: item.kind === 'never'
        ? { kind: 'never' as const }
        : item.kind === 'fresh'
          ? { kind: 'fresh' as const, at: '2026-01-01T00:00:00Z', sessionId: 'run-0' }
          : { kind: 'stale' as const, at: '2026-01-01T00:00:00Z', sessionId: 'run-0', changedAt: '2026-01-01T01:00:00Z', sources: ['code'] },
      sessions: [],
    })),
  };
}

describe('changeMasterSuggestions', () => {
  it('proposes Start Apply, status check, and Open PR / target repos when ready to apply (0/12)', () => {
    const out = changeMasterSuggestions({
      detail: makeDetail({
        actions: [
          makeAction({ name: 'Apply', step: 'Apply', enabled: true }),
          makeAction({ name: 'Open PR', step: 'Propose', enabled: true }),
        ],
      }),
      sessions: [],
    });
    expect(out.map((item) => item.label)).toEqual(['Start Apply', 'Status update', 'Open specs PR']);
  });

  it('proposes fixing review findings when review gate blocks Apply with REVISE', () => {
    const out = changeMasterSuggestions({
      detail: makeDetail({
        review: { verdict: 'REVISE', changesApplied: 'n/a', passed: false },
        reviewGate: 'review.md verdict is REVISE',
      }),
      sessions: [],
    });
    expect(out.map((item) => item.label)).toEqual(['Fix review findings', 'Status update', 'Re-run Review']);
  });

  it('proposes applying review changes when review gate blocks with APPROVE_WITH_CHANGES', () => {
    const out = changeMasterSuggestions({
      detail: makeDetail({
        review: { verdict: 'APPROVE_WITH_CHANGES', changesApplied: 'no', passed: false },
        reviewGate: 'review.md changes are not applied yet',
      }),
      sessions: [],
    });
    expect(out[0]?.label).toBe('Apply review changes');
    expect(out.length).toBeLessThanOrEqual(MAX_SUGGESTIONS);
  });

  it('proposes Propose and Review actions in the Propose phase', () => {
    const startPropose = changeMasterSuggestions({
      detail: makeDetail({
        step: 'Propose',
        stepIndex: 0,
        label: 'Started',
        tasks: null,
        review: null,
        artifacts: [{ id: 'proposal', generates: 'proposal.md', present: false, paths: [] }],
        next: { name: 'Propose', text: 'Propose', enabled: true, waitText: null },
      }),
      sessions: [],
    });
    expect(startPropose[0]?.label).toBe('Start Propose');

    const readyForReview = changeMasterSuggestions({
      detail: makeDetail({
        step: 'Propose',
        stepIndex: 0,
        label: 'Design',
        tasks: null,
        review: null,
        next: { name: 'Review', text: 'Review', enabled: true, waitText: null },
      }),
      sessions: [],
    });
    expect(readyForReview[0]?.label).toBe('Start Review');
  });

  it('proposes continuing Apply with remaining count and running stale checks mid-Apply', () => {
    const out = changeMasterSuggestions({
      detail: makeDetail({
        label: 'Applying',
        tasks: { done: 7, total: 12 },
      }),
      checks: makeChecks([{ name: 'Code review', kind: 'stale' }, { name: 'Code quality', kind: 'fresh' }]),
      sessions: [],
    });
    expect(out.map((item) => item.label)).toEqual(['Continue Apply (5 left)', 'Status update', 'Run Code review']);
  });

  it('proposes verification and checks once all tasks are ticked', () => {
    const out = changeMasterSuggestions({
      detail: makeDetail({
        label: 'Ready to verify',
        tasks: { done: 12, total: 12 },
        next: { name: 'Apply', text: 'Verify', enabled: true, waitText: null },
      }),
      checks: makeChecks([{ name: 'Code review', kind: 'never' }, { name: 'Code quality', kind: 'never' }]),
      sessions: [],
    });
    expect(out.map((item) => item.label)).toEqual(['Verify the change', 'Status update', 'Run code checks']);
  });

  it('proposes Archive first once it is next, offering no code check after Sync', () => {
    const out = changeMasterSuggestions({
      detail: makeDetail({
        label: 'Ready to archive',
        tasks: { done: 12, total: 12 },
        actions: [
          makeAction({ name: 'Sync', step: 'Archive', enabled: true, lastRun: { sessionId: 's', at: '2026-01-01T00:00:00Z' } }),
          makeAction({ name: 'Archive', step: 'Archive', enabled: true }),
          makeAction({ name: 'Local env', step: 'Apply', enabled: true }),
        ],
        next: { name: 'Archive', text: 'Archive the change', enabled: true, waitText: null },
      }),
      checks: makeChecks([{ name: 'Code review', kind: 'never' }, { name: 'Code quality', kind: 'stale' }]),
      sessions: [],
    });
    expect(out.map((item) => item.label)).toEqual(['Archive change', 'Status update', 'Start Local env']);
  });

  it('offers no code check after Sync when Archive cannot start yet', () => {
    const out = changeMasterSuggestions({
      detail: makeDetail({
        label: 'Ready to archive',
        tasks: { done: 12, total: 12 },
        actions: [
          makeAction({ name: 'Archive', step: 'Archive', enabled: false, running: { sessionId: 'a', state: 'running' } }),
        ],
        next: { name: 'Archive', text: 'Archive the change', enabled: false, waitText: 'Archive is already running' },
      }),
      checks: makeChecks([{ name: 'SonarQube', kind: 'never' }]),
      sessions: [],
    });
    expect(out.map((item) => item.label)).toEqual(['Status update']);
  });

  it('keeps the outdated checks before Sync and Archive while the change still has to sync', () => {
    const out = changeMasterSuggestions({
      detail: makeDetail({
        label: 'Ready to archive',
        tasks: { done: 12, total: 12 },
        actions: [
          makeAction({ name: 'Sync', step: 'Archive', enabled: true }),
          makeAction({ name: 'Archive', step: 'Archive', enabled: false, waitText: 'Sync first' }),
        ],
        next: { name: 'Code review', text: 'Run code checks', enabled: true, waitText: null, checks: ['Code review'] },
      }),
      checks: makeChecks([{ name: 'Code review', kind: 'stale' }]),
      repos: { repos: [] } as never,
      sessions: [],
    });
    expect(out.map((item) => item.label)).toEqual(['Run Code review', 'Sync specs', 'Status update']);
  });

  it('surfaces failed and user-waiting sessions ahead of routine steps while capping at 5', () => {
    const out = changeMasterSuggestions({
      detail: makeDetail(),
      sessions: [
        makeSession({ id: 'self', kind: 'workspace-master', state: 'error', openspec: { change: 'desk-201', stage: null } }),
        makeSession({ id: 's-fail', state: 'error', openspec: { change: 'desk-201', stage: 'Apply' } }),
        makeSession({ id: 's-wait', state: 'needs', openspec: { change: 'desk-201', stage: 'Review' } }),
        makeSession({ id: 's-parent-wait', state: 'needs', questionFor: { sessionId: 'self', title: 'Change Master' } }),
        makeSession({ id: 's-archived', state: 'error', archivedAt: '2026-01-02T00:00:00Z' }),
      ],
      selfId: 'self',
    });
    expect(out).toHaveLength(MAX_SUGGESTIONS);
    expect(out.map((item) => item.label)).toEqual(['Check failed Apply', 'What needs my input?', 'Start Apply', 'Status update', 'Check target repos']);
  });

  it('suggests Sync only once tasks are done and code PRs are merged, and Archive only after Sync', () => {
    const repo = (state: string) => ({ self: false, name: 'ui', pr: { state } }) as never;
    const base = (syncRun: boolean, prState: string) => changeMasterSuggestions({
      detail: makeDetail({
        label: 'Ready to archive',
        tasks: { done: 12, total: 12 },
        actions: [
          makeAction({ name: 'Sync', step: 'Archive', enabled: true, lastRun: syncRun ? { sessionId: 's', at: '2026-01-01T00:00:00Z' } : null }),
          makeAction({ name: 'Archive', step: 'Archive', enabled: true }),
        ],
        next: { name: 'Archive', text: 'Archive', enabled: true, waitText: null },
      }),
      repos: { repos: [repo(prState)] } as never,
      sessions: [],
    }).map((item) => item.label);

    expect(base(false, 'OPEN')).toContain('Check PR merges');
    expect(base(false, 'OPEN')).not.toContain('Sync specs');
    expect(base(false, 'OPEN')).not.toContain('Archive change');
    expect(base(false, 'MERGED')).toContain('Sync specs');
    expect(base(false, 'MERGED')).not.toContain('Archive change');
    expect(base(true, 'MERGED')).toContain('Archive change');
    expect(base(true, 'MERGED')).not.toContain('Sync specs');
  });

  it('handles archived changes and null detail gracefully', () => {
    const archived = changeMasterSuggestions({
      detail: makeDetail({ archived: true, step: 'Archive', stepIndex: 2, label: 'Archived' }),
      sessions: [makeSession({ id: 'done-1', state: 'idle', lastTurnEndedAt: '2026-01-01T01:00:00Z' })],
    });
    expect(archived.map((item) => item.label)).toEqual(['Summarize this change', 'Check main specs', 'Archive finished sessions']);

    const fallback = changeMasterSuggestions({ detail: null, sessions: [] });
    expect(fallback.length).toBeLessThanOrEqual(MAX_SUGGESTIONS);
    expect(fallback[0]?.label).toBe('Status update');
  });

  it('offers no stage prompts on an archived change, not even the Change Master\'s stage-oriented examples', () => {
    const archived = changeMasterSuggestions({
      detail: makeDetail({ archived: true, step: 'Archive', stepIndex: 2, label: 'Archived' }),
      sessions: [],
    });
    expect(archived.map((item) => item.label)).toEqual(['Summarize this change', 'Check main specs', 'Any follow-up work?']);
    const card = readFileSync(new URL('./SuggestedPrompts.svelte', import.meta.url), 'utf8');
    // The card drops the example asks for an archived change, and waits for the detail before showing any.
    expect(card).toContain('const archived = $derived(role === \'change master\' && !!watch.detail?.archived);');
    expect(card).toMatch(/if \(role === 'change master' && !watch\.detail && !watch\.error\) return \[\];/);
    expect(card).toContain('changeMasterAskList(items, archived ? [] : examples)');
  });
});

describe('changeMasterAskList', () => {
  it('puts the state-driven suggestions first, then the example asks as quoted prompts', () => {
    const suggestions = changeMasterSuggestions({ detail: makeDetail(), sessions: [] });
    const asks = changeMasterAskList(suggestions, ['Where does desk-201 stand?', "What's blocking Apply?"]);
    expect(asks.slice(0, suggestions.length)).toEqual(suggestions);
    expect(asks.slice(suggestions.length)).toEqual([
      { label: 'Where does desk-201 stand?', prompt: 'Where does desk-201 stand?', quote: true },
      { label: "What's blocking Apply?", prompt: "What's blocking Apply?", quote: true },
    ]);
  });

  it('drops an example that repeats a suggestion prompt or is empty', () => {
    const suggestions = [{ label: 'Status update', prompt: 'Status update', icon: 'activity' as const }];
    const asks = changeMasterAskList(suggestions, ['Status update', '  ', '  What is next?  ']);
    expect(asks.map((item) => item.prompt)).toEqual(['Status update', 'What is next?']);
  });
});

describe('workspaceMasterSuggestions', () => {
  it('guides starting a new change when no active changes exist', () => {
    const empty = workspaceMasterSuggestions({ changes: [], archivedCount: 0, sessions: [] });
    expect(empty.map((item) => item.label)).toEqual(['Start a new change', 'Summarize workspace specs', 'Check code repos']);

    const withHistory = workspaceMasterSuggestions({ changes: [], archivedCount: 2, sessions: [] });
    expect(withHistory[2]?.label).toBe('Review recent changes');
  });

  it('names the single active change and proposes advancing it', () => {
    const out = workspaceMasterSuggestions({
      changes: [makeChangeSummary({ name: 'DESK-201', label: 'Ready to apply' })],
      archivedCount: 0,
      sessions: [],
    });
    expect(out.map((item) => item.label)).toEqual(['Where does DESK-201 stand?', 'Start Apply on DESK-201', 'Start a new change', 'What should I focus on?']);
  });

  it('prioritizes failed and waiting sessions, then workspace status, capped at 5', () => {
    const out = workspaceMasterSuggestions({
      changes: [
        makeChangeSummary({ id: 'a', name: 'A-1', review: { verdict: 'REVISE', changesApplied: 'n/a', passed: false } }),
        makeChangeSummary({ id: 'b', name: 'B-2', label: 'Ready to archive' }),
      ],
      archivedCount: 0,
      sessions: [
        makeSession({ id: 'orch', kind: 'workspace-master', state: 'running' }),
        makeSession({ id: 's-err', state: 'interrupted' }),
        makeSession({ id: 's-ask', state: 'needs' }),
      ],
      selfId: 'orch',
    });
    expect(out.map((item) => item.label)).toEqual(['Check failed session', 'What needs my input?', 'Workspace status', 'Unblock A-1 review', 'Start a new change']);
  });

  it('proposes unblocking reviews or archiving finished changes across multiple changes', () => {
    const reviewBlocked = workspaceMasterSuggestions({
      changes: [
        makeChangeSummary({ id: 'a', name: 'A-1', review: { verdict: 'REVISE', changesApplied: 'n/a', passed: false } }),
        makeChangeSummary({ id: 'b', name: 'B-2', label: 'Applying' }),
      ],
      archivedCount: 0,
      sessions: [],
    });
    expect(reviewBlocked.map((item) => item.label)).toEqual(['Workspace status', 'Unblock A-1 review', 'Start a new change', 'What should I focus on?']);

    const readyArchive = workspaceMasterSuggestions({
      changes: [
        makeChangeSummary({ id: 'a', name: 'A-1', label: 'Ready to archive' }),
        makeChangeSummary({ id: 'b', name: 'B-2', label: 'Applying' }),
      ],
      archivedCount: 0,
      sessions: [],
    });
    expect(readyArchive.map((item) => item.label)).toEqual(['Workspace status', 'Archive A-1', 'Start a new change', 'What should I focus on?']);
  });
});
