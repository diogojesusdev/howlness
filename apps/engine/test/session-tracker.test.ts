import fs from 'node:fs';
import path from 'node:path';
import {
  backendSessionTracker,
  updateBackendSessionTracker,
  type BackendId,
  type EngineEvent,
  type SessionTrackerState,
  type Settings,
} from '@howlness/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildAnchors,
  buildTrackerInput,
  cleanLabel,
  fallbackGoals,
  mergeStoredGoals,
  orderGoals,
  parseTrackerAnswer,
  previousLabels,
  sessionActivityMs,
  sessionPhase,
  SessionTracker,
  trackedSessions,
  validateTrackerAnswer,
  type SessionTrackerPort,
  type SessionTrackerOptions,
  type TrackerSessionFact,
  type TrackerTarget,
} from '../src/session-tracker.js';
import type { EventInput } from '../src/ws.js';
import { removeTempDir, tempDir } from './helpers/tmp.js';

const AT = Date.parse('2026-12-30T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const iso = (ms: number): string => new Date(ms).toISOString();

function fact(id: string, over: Partial<TrackerSessionFact> = {}): TrackerSessionFact {
  return {
    id,
    title: `Session ${id}`,
    scopeId: 'scope-1',
    workspace: 'howlness',
    backend: 'openrouter',
    state: 'idle',
    createdAt: iso(AT - HOUR),
    updatedAt: iso(AT - 60_000),
    lastTurnEndedAt: iso(AT - 60_000),
    ...over,
  };
}

const idsOf = (facts: readonly TrackerSessionFact[]): string[] => facts.map((entry) => entry.id);

describe('the Sessions Tracker settings helpers', () => {
  it('defaults to Auto at low effort, on, per backend', () => {
    expect(backendSessionTracker(undefined, 'openrouter')).toEqual({ model: null, thinking: 'low', enabled: true });
    expect(backendSessionTracker({ sessionTracker: {} }, 'copilot')).toEqual({ model: null, thinking: 'low', enabled: true });
  });

  it('reads each backend’s own saved pick and turns it off only when explicitly saved', () => {
    const settings: Pick<Settings, 'sessionTracker'> = {
      sessionTracker: {
        openrouter: { model: 'mock/mock-alt', thinking: 'high', enabled: false },
        copilot: { model: 'copilot/gpt-5', thinking: '' },
      },
    };
    expect(backendSessionTracker(settings, 'openrouter')).toEqual({ model: 'mock/mock-alt', thinking: 'high', enabled: false });
    expect(backendSessionTracker(settings, 'copilot')).toEqual({ model: 'copilot/gpt-5', thinking: 'low', enabled: true });
  });

  it('ignores Auto and a model that belongs to another backend', () => {
    expect(backendSessionTracker({ sessionTracker: { openrouter: { model: 'auto' } } }, 'openrouter').model).toBeNull();
    expect(backendSessionTracker({ sessionTracker: { openrouter: { model: 'copilot/gpt-5' } } }, 'openrouter').model).toBeNull();
  });

  it('saves one backend’s pick and keeps every other backend', () => {
    const saved = updateBackendSessionTracker(
      { sessionTracker: { copilot: { enabled: false, model: 'copilot/gpt-5' } } },
      'openrouter',
      { model: 'mock/mock-alt' },
    );
    expect(saved).toEqual({
      copilot: { enabled: false, model: 'copilot/gpt-5' },
      openrouter: { model: 'mock/mock-alt' },
    });
  });
});

describe('labels and phases', () => {
  it('collapses whitespace and cuts long labels', () => {
    expect(cleanLabel('  Fix   the\nlogin  bug ')).toBe('Fix the login bug');
    expect(cleanLabel('x'.repeat(80))).toHaveLength(60);
    expect(cleanLabel(42)).toBe('');
  });

  it('maps session states to display phases', () => {
    expect(sessionPhase(fact('a', { state: 'needs' }))).toBe('needs');
    expect(sessionPhase(fact('a', { state: 'running' }))).toBe('working');
    expect(sessionPhase(fact('a', { state: 'error' }))).toBe('failed');
    expect(sessionPhase(fact('a', { state: 'interrupted' }))).toBe('interrupted');
    expect(sessionPhase(fact('a', { state: 'idle' }))).toBe('done');
  });
});

describe('the activity window', () => {
  it('keeps working and waiting sessions regardless of age, and drops idle ones older than four hours', () => {
    const old = fact('old', { createdAt: iso(AT - 5 * HOUR), updatedAt: iso(AT - 5 * HOUR), lastTurnEndedAt: iso(AT - 5 * HOUR) });
    const recent = fact('recent', { createdAt: iso(AT - HOUR) });
    const working = fact('working', { state: 'running', createdAt: iso(AT - 10 * HOUR), lastTurnEndedAt: iso(AT - 10 * HOUR), updatedAt: iso(AT - 10 * HOUR) });
    const waiting = fact('waiting', { state: 'needs', createdAt: iso(AT - 10 * HOUR), lastTurnEndedAt: null, updatedAt: iso(AT - 10 * HOUR) });
    expect(idsOf(trackedSessions([old, recent, working, waiting], new Map(), AT))).toEqual(['recent', 'working', 'waiting']);
    expect(idsOf(trackedSessions([old, recent, working, waiting], new Map([['old', iso(AT - HOUR)]]), AT))).toEqual(['old', 'recent', 'working', 'waiting']);
  });

  it('takes the latest of created, last turn end, messaged and observed activity', () => {
    const entry = fact('a', { createdAt: iso(AT - 3 * HOUR), lastTurnEndedAt: iso(AT - 2 * HOUR), messagedAt: iso(AT - HOUR) });
    expect(sessionActivityMs(entry, new Map())).toBe(AT - HOUR);
    expect(sessionActivityMs(entry, new Map([['a', iso(AT - 10_000)]]))).toBe(AT - 10_000);
  });
});

describe('anchors (known facts before the model)', () => {
  const lead = fact('lead', {
    title: 'Should we ship the beta?',
    leadRole: 'workspace-master',
    requestAt: iso(AT - 10 * 60_000),
    updatedAt: iso(AT - 30_000),
  });
  const launchedForAsk = fact('launched-now', {
    title: 'Update the pricing docs',
    launchedBy: 'lead',
    launchedByRole: 'workspace-master',
    launchedByTitle: 'Should we ship the beta?',
    createdAt: iso(AT - 5 * 60_000),
  });
  const launchedEarlier = fact('launched-old', {
    title: 'Fix the login redirect bug',
    launchedBy: 'lead',
    launchedByRole: 'workspace-master',
    launchedByTitle: 'Should we ship the beta?',
    createdAt: iso(AT - 30 * 60_000),
  });
  const changeA = fact('change-a', { openspec: { change: 'PROJ-1-add-pricing', stage: 'apply', subject: 'Pricing' } });
  const changeB = fact('change-b', { openspec: { change: 'PROJ-1-add-pricing', stage: 'review' }, jiraKey: 'PROJ-1' });
  const jira = fact('jira', { jiraKey: 'PROJ-2' });
  const group = fact('group', { groupId: 'grp-1', jiraKey: 'PROJ-2', reviewLabel: 'howlness#7' });
  const review = fact('review', { reviewId: 'rev-1', reviewLabel: 'howlness#7' });
  const plainA = fact('plain-a', { workspace: 'same-repo' });
  const plainB = fact('plain-b', { workspace: 'same-repo' });

  it('groups by OpenSpec change, review group, Jira key, review, and the lead’s current request', () => {
    const info = buildAnchors([changeA, changeB, jira, group, review, lead, launchedForAsk, launchedEarlier, plainA, plainB]);
    const byId = new Map(info.anchors.map((anchor) => [anchor.id, anchor]));
    expect(byId.get('openspec:scope-1:PROJ-1-add-pricing')?.sessionIds.sort()).toEqual(['change-a', 'change-b']);
    expect(byId.get('review-group:grp-1')?.sessionIds).toEqual(['group']);
    expect(byId.get('jira:PROJ-2')?.sessionIds).toEqual(['jira']);
    expect(byId.get('review:rev-1')?.sessionIds).toEqual(['review']);
    expect(byId.get('request:lead')?.sessionIds.sort()).toEqual(['launched-now', 'lead']);
    expect(byId.get('request:lead')?.label).toBe('Should we ship the beta?');
    expect(info.anchorOf.has('launched-old')).toBe(false);
    expect(info.anchorOf.has('plain-a')).toBe(false);
    expect(info.anchorOf.has('plain-b')).toBe(false);
  });

  it('gives a session its highest-priority anchor only once', () => {
    const info = buildAnchors([fact('both', { openspec: { change: 'CHG' }, jiraKey: 'PROJ-3', reviewId: 'rev-2' })]);
    expect(info.anchors).toHaveLength(1);
    expect(info.anchors[0]?.id).toBe('openspec:scope-1:CHG');
    expect(info.anchors[0]?.label).toBe('CHG');
  });

  it('never treats a shared workspace as an anchor', () => {
    const info = buildAnchors([plainA, plainB]);
    expect(info.anchors).toEqual([]);
    expect(info.anchorOf.size).toBe(0);
  });

  it('keeps only the sessions launched for the lead’s current ask when its request time is known', () => {
    const otherLeadTime = fact('other-lead', {
      title: 'Later request',
      leadRole: 'workspace-master',
      requestAt: iso(AT - 20 * 60_000),
    });
    const child = fact('child', {
      launchedBy: 'other-lead',
      launchedByRole: 'workspace-master',
      createdAt: iso(AT - 25 * 60_000),
      launchedByRequestAt: undefined,
    });
    const info = buildAnchors([otherLeadTime, child]);
    const ownAnchor = info.anchors.find((anchor) => anchor.id === 'request:other-lead');
    expect(ownAnchor?.sessionIds).toEqual(['other-lead']);
    expect(info.anchorOf.has('child')).toBe(false);
  });

  it('keeps sessions launched by a lead without a recorded request time together', () => {
    const bareLead = fact('bare-lead', { title: 'A request', leadRole: 'workspace-master' });
    const child = fact('child', {
      launchedBy: 'bare-lead',
      launchedByRole: 'workspace-master',
      createdAt: iso(AT - 5 * HOUR),
    });
    const info = buildAnchors([bareLead, child]);
    expect(info.anchors.find((anchor) => anchor.id === 'request:bare-lead')?.sessionIds.sort()).toEqual(['bare-lead', 'child']);
  });
});

describe('the structural fallback before the first model answer', () => {
  it('groups anchored sessions and keeps unanchored sessions on their own, ordering needs first', () => {
    const changeA = fact('change-a', { openspec: { change: 'PROJ-1-add-pricing' } });
    const changeB = fact('change-b', { openspec: { change: 'PROJ-1-add-pricing' } });
    const plain = fact('plain', { title: 'Fix the login redirect bug' });
    const waiting = fact('waiting', { title: 'Should we ship the beta?', state: 'needs' });
    const goals = fallbackGoals([changeB, plain, changeA, waiting]);
    expect(goals.map((goal) => goal.label)).toEqual(['Should we ship the beta?', 'PROJ-1-add-pricing', 'Fix the login redirect bug']);
    expect(goals[1]?.sessionIds.sort()).toEqual(['change-a', 'change-b']);
    expect(goals[2]?.sessionIds).toEqual(['plain']);
  });
});

describe('ordering goals', () => {
  it('puts needs first, then working, failed, and done last, with recent goals first within a rank', () => {
    const facts = [
      fact('done-a', { updatedAt: iso(AT - 5000) }),
      fact('done-b', { updatedAt: iso(AT - 5000) }),
      fact('failed', { state: 'error', updatedAt: iso(AT - 9000) }),
      fact('working', { state: 'running', updatedAt: iso(AT - 1000) }),
      fact('working-older', { state: 'running', updatedAt: iso(AT - 2000) }),
      fact('waiting', { state: 'needs', updatedAt: iso(AT - 5000) }),
    ];
    const goals = orderGoals([
      { id: 'g-done', label: 'Done', sessionIds: ['done-a', 'done-b'] },
      { id: 'g-failed', label: 'Failed', sessionIds: ['failed'] },
      { id: 'g-working', label: 'Working', sessionIds: ['working', 'done-a'] },
      { id: 'g-working-old', label: 'Working older', sessionIds: ['working-older'] },
      { id: 'g-needs', label: 'Needs', sessionIds: ['waiting', 'working', 'done-a'] },
      { id: 'g-empty', label: 'Empty', sessionIds: ['ghost'] },
    ], facts);
    expect(goals.map((goal) => goal.label)).toEqual(['Needs', 'Working', 'Working older', 'Failed', 'Done']);
    // Within a goal: needs, then working, then done.
    expect(goals[0]?.sessionIds).toEqual(['waiting', 'working', 'done-a']);
    expect(goals[4]?.sessionIds).toEqual(['done-a', 'done-b']);
    expect(goals[1]?.sessionIds).toEqual(['working', 'done-a']);
  });
});

describe('parsing the model answer', () => {
  it('reads JSON even when the model wraps it in a sentence or a code fence', () => {
    const answer = parseTrackerAnswer('Here you go:\n```json\n{"goals":[{"label":"Ship it","sessionIds":["a"]}]}\n```');
    expect(answer).toEqual({ goals: [{ label: 'Ship it', sessionIds: ['a'] }] });
  });

  it('throws a clear error when there is no JSON, invalid JSON, or no goals', () => {
    expect(() => parseTrackerAnswer('no json here')).toThrow('the tracker answered without JSON');
    expect(() => parseTrackerAnswer('{"goals": [}')).toThrow('the tracker answered with invalid JSON');
    expect(() => parseTrackerAnswer('{"answer": []}')).toThrow('the tracker answer has no goals');
  });
});

describe('validating and repairing the model answer', () => {
  const changeA = fact('a', { title: 'Draft the pricing page', openspec: { change: 'CHG-1-pricing' } });
  const changeB = fact('b', { title: 'Review the pricing page', openspec: { change: 'CHG-1-pricing' } });
  const plainC = fact('c', { title: 'Fix the login redirect bug' });
  const plainD = fact('d', { title: 'Update the release notes' });

  it('pulls anchored sessions together, drops unknown ids, keeps every session and trims labels', () => {
    const facts = [changeA, changeB, plainC, plainD];
    const info = buildAnchors(facts);
    const goals = validateTrackerAnswer({
      goals: [
        {
          label: '  Update   pricing page and release notes for the beta rollout plan  ',
          sessionIds: ['a', 'ghost'],
          subgroups: [{ label: 'Writing   the pricing docs and release notes', sessionIds: ['a', 'ghost'] }],
        },
        { label: 'Fix the login redirect bug', sessionIds: ['b', 'c'] },
      ],
    }, facts, info.anchors, info.anchorOf);
    expect(goals).toHaveLength(3);
    expect(goals[0]?.label.startsWith('Update pricing page')).toBe(true);
    expect(goals[0]?.label.length).toBeLessThanOrEqual(60);
    expect(goals.map((goal) => goal.label).slice(1)).toEqual(['Fix the login redirect bug', 'Update the release notes']);
    expect(goals[0]?.sessionIds).toEqual(['a', 'b']);
    expect(goals[1]?.sessionIds).toEqual(['c']);
    expect(goals[2]?.sessionIds).toEqual(['d']);
    expect(goals[0]?.subgroups?.[0]?.sessionIds).toEqual(['a']);
    expect(goals[0]?.subgroups?.[0]?.label.length).toBeLessThanOrEqual(40);
    expect(goals[0]?.subgroups?.[0]?.label.startsWith('Writing the pricing docs')).toBe(true);
  });

  it('creates the anchor goal when the model forgot all its sessions', () => {
    const facts = [changeA, changeB, plainC];
    const info = buildAnchors(facts);
    const goals = validateTrackerAnswer({ goals: [{ label: 'Login work', sessionIds: ['c'] }] }, facts, info.anchors, info.anchorOf);
    const anchorGoal = goals.find((goal) => goal.label === 'CHG-1-pricing');
    expect(anchorGoal?.sessionIds.sort()).toEqual(['a', 'b']);
    expect(goals.find((goal) => goal.label === 'Login work')?.sessionIds).toEqual(['c']);
  });

  it('drops empty goals, duplicate ids and subgroups whose sessions are not in the goal, and cuts subgroup labels', () => {
    const facts = [plainC, plainD];
    const goals = validateTrackerAnswer({
      goals: [
        { label: '', sessionIds: [], subgroups: [{ label: 'Empty', sessionIds: [] }] },
        {
          label: '',
          sessionIds: ['c', 'c'],
          subgroups: [
            { label: '  ', sessionIds: ['c'] },
            { label: 's'.repeat(80), sessionIds: ['c', 'c', 'ghost'] },
          ],
        },
        { label: 'Second goal', sessionIds: ['c', 'd'] },
      ],
    }, facts, [], new Map());
    expect(goals).toHaveLength(2);
    // The empty label falls back to the first session's title; duplicate id c stays in the first goal only.
    expect(goals[0]?.label).toBe('Fix the login redirect bug');
    expect(goals[0]?.sessionIds).toEqual(['c']);
    expect(goals[0]?.subgroups).toHaveLength(1);
    expect(goals[0]?.subgroups?.[0]?.label).toHaveLength(40);
    expect(goals[0]?.subgroups?.[0]?.sessionIds).toEqual(['c']);
    expect(goals[1]?.label).toBe('Second goal');
    expect(goals[1]?.sessionIds).toEqual(['d']);
  });

  it('rejects an answer whose goals is not an array', () => {
    expect(() => validateTrackerAnswer({ goals: 'nope' }, [plainC], [], new Map())).toThrow('the tracker answer has no goals');
  });
});

describe('fitting a stored grouping to the sessions in the window', () => {
  const p = fact('p', { title: 'Update the pricing page', openspec: { change: 'CHG-pricing' }, updatedAt: iso(AT - 3000) });
  const q = fact('q', { title: 'Review the pricing page', openspec: { change: 'CHG-pricing' }, updatedAt: iso(AT - 2000) });
  const n = fact('n', { title: 'New unrelated session', updatedAt: iso(AT - 1000) });

  it('drops missing sessions and empty goals, keeps labels, and puts a new anchored session in its anchor goal', () => {
    const stored = [
      {
        id: 'g1',
        label: 'Update the pricing page and release notes',
        subgroups: [{ label: 'Writing the docs', sessionIds: ['p', 'gone'] }],
        sessionIds: ['p', 'gone'],
      },
      { id: 'g2', label: 'Old finished goal', sessionIds: ['idle'] },
    ];
    const goals = mergeStoredGoals(stored, [p, q, n]);
    // All done goals rank equally; the more recently active goal comes first.
    expect(goals.map((goal) => goal.label)).toEqual(['New unrelated session', 'Update the pricing page and release notes']);
    expect(goals[1]?.sessionIds.sort()).toEqual(['p', 'q']);
    expect(goals[1]?.subgroups).toEqual([{ label: 'Writing the docs', sessionIds: ['p'] }]);
    expect(goals[0]?.sessionIds).toEqual(['n']);
  });

  it('gives a new unanchored session its own goal instead of guessing', () => {
    const stored = [{ id: 'g1', label: 'Update the pricing page', sessionIds: ['p'] }];
    const goals = mergeStoredGoals(stored, [p, fact('u', { title: 'Unrelated login fix' })]);
    expect(goals.map((goal) => goal.label)).toEqual(['Update the pricing page', 'Unrelated login fix']);
  });

  it('adds a new anchor group when none of its sessions were seen before', () => {
    const stored = [{ id: 'g1', label: 'Old goal', sessionIds: ['p'] }];
    const goals = mergeStoredGoals(stored, [p, fact('x', { title: 'First change session', openspec: { change: 'CHG-new' } }), fact('y', { title: 'Second change session', openspec: { change: 'CHG-new' } })]);
    expect(goals.find((goal) => goal.label === 'CHG-new')?.sessionIds.sort()).toEqual(['x', 'y']);
  });
});

describe('the input sent to the model', () => {
  it('carries short facts, anchors and the previous grouping, with no conversation', () => {
    const a = fact('a', {
      title: 'Fix the login redirect bug',
      emoji: '🐛',
      repo: 'howlness',
      state: 'needs',
      lastResult: 'The redirect test fails on the /login route',
      goalStatus: 'active',
      todosDone: 1,
      todosTotal: 3,
      openspec: { change: 'CHG-1', stage: 'apply', subject: 'Login' },
      updatedAt: iso(AT - 5000),
      lastTurnEndedAt: iso(AT - 5000),
    });
    const b = fact('b', { title: 'Review the login fix', updatedAt: iso(AT - 8000) });
    const goals = [{ id: 'g1', label: 'Fix the login redirect', subgroups: [{ label: 'Apply', sessionIds: ['a'] }], sessionIds: ['a', 'b'] }];
    const previous = previousLabels(goals);
    expect(previous.get('a')).toEqual({ goal: 'Fix the login redirect', subgroup: 'Apply' });
    expect(previous.get('b')).toEqual({ goal: 'Fix the login redirect' });
    const info = buildAnchors([a, b]);
    const input = buildTrackerInput(iso(AT), [b, a], info.anchors, info.anchorOf, previous, new Map([['b', iso(AT - 1000)]])) as {
      now: string;
      anchors: Array<{ id: string; sessionIds: string[] }>;
      sessions: Array<Record<string, unknown>>;
    };
    expect(input.now).toBe(iso(AT));
    expect(input.anchors).toEqual([{ id: 'openspec:scope-1:CHG-1', label: 'CHG-1', sessionIds: ['a'] }]);
    // Ordered needs first, then recent; the input carries only facts, never message text.
    expect(input.sessions.map((entry) => entry.id)).toEqual(['a', 'b']);
    const first = input.sessions[0]!;
    expect(first.title).toBe('Fix the login redirect bug');
    expect(first.state).toBe('needs');
    expect(first.change).toBe('CHG-1');
    expect(first.stage).toBe('apply');
    expect(first.todos).toBe('1/3');
    expect(first.anchor).toBe('openspec:scope-1:CHG-1');
    expect(first.previousGoal).toBe('Fix the login redirect');
    expect(first.previousSubgroup).toBe('Apply');
    expect(first.lastActivityAt).toBe(iso(AT - 5000));
    expect(Object.keys(first)).not.toContain('messages');
    expect(input.sessions[1]?.lastActivityAt).toBe(iso(AT - 1000));
  });
});

interface HarnessOptions {
  facts?: TrackerSessionFact[];
  settings?: Settings;
  answer?: string | ((input: { target: TrackerTarget; system: string; prompt: string; timeoutMs: number }) => string | Promise<string>);
  debounceMs?: number;
  staleMs?: number;
  windowMs?: number;
  unavailableModel?: boolean;
  models?: TrackerTarget[];
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function settingsFor(backend: BackendId, tracker?: Record<string, unknown>): Settings {
  return { backend, ...(tracker ? { sessionTracker: { [backend]: tracker } } : {}) } as unknown as Settings;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check: () => boolean, ms = 1500): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out waiting for the tracker');
    await sleep(5);
  }
}

function harness(options: HarnessOptions = {}) {
  const dir = tempDir('tracker-');
  const file = path.join(dir, 'session-tracker.json');
  let settings = options.settings ?? settingsFor('openrouter');
  let facts = options.facts ?? [fact('a', { state: 'needs', title: 'Should we ship the beta?' }), fact('b', { title: 'Fix the login redirect bug' })];
  let answer = options.answer ?? JSON.stringify({ goals: [{ label: 'Ship the beta', sessionIds: ['a', 'b'] }] });
  let now = AT;
  let unavailable = options.unavailableModel === true;
  const listeners = new Set<(event: EngineEvent) => void>();
  const published: Array<{ type: string; tracker?: SessionTrackerState; [key: string]: unknown }> = [];
  const calls: Array<{ target: TrackerTarget; system: string; prompt: string; timeoutMs: number }> = [];
  const removeListeners = new Set<(id: string, hidden: boolean) => void>();
  const hub: SessionTrackerOptions['hub'] = {
    publish(event: EventInput) {
      const entry = event as unknown as { type: string; tracker?: SessionTrackerState };
      published.push(entry);
      return entry;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const port: SessionTrackerPort = {
    facts: () => facts,
    isTracked: (id) => facts.some((entry) => entry.id === id),
    resolveModel: async (backend, want) => {
      if (unavailable) return null;
      return options.models?.find((model) => model.backend === backend && (want.model == null || model.ref === want.model))
        ?? { backend, ref: want.model ?? `${backend}/fastest`, thinking: want.thinking };
    },
    runModel: async (input) => {
      calls.push(input);
      const text = typeof answer === 'function' ? await answer(input) : answer;
      return { text };
    },
    addRemoveListener: (listener) => {
      removeListeners.add(listener);
      return () => removeListeners.delete(listener);
    },
    now: () => now,
  };
  const tracker = new SessionTracker({
    hub,
    settings: { get: () => settings },
    port,
    file,
    debounceMs: options.debounceMs ?? 25,
    staleMs: options.staleMs ?? 1000,
    windowMs: options.windowMs ?? 4 * HOUR,
  });
  cleanups.push(() => {
    tracker.dispose();
    removeTempDir(dir);
  });
  const emit = (event: EngineEvent): void => {
    for (const listener of listeners) listener(event);
  };
  const trackerEvents = (): Array<{ tracker?: SessionTrackerState }> => published.filter((entry) => entry.type === 'session-tracker.changed');
  return {
    tracker,
    file,
    port,
    calls,
    published,
    trackerEvents,
    emit,
    removeListeners,
    setAnswer: (next: typeof answer) => { answer = next; },
    setFacts: (next: TrackerSessionFact[]) => { facts = next; },
    setSettings: (next: Settings) => { settings = next; },
    setUnavailable: (next: boolean) => { unavailable = next; },
    advance: (deltaMs: number) => { now += deltaMs; },
    touchActivity: (id: string, hidden = false) => { for (const listener of removeListeners) listener(id, hidden); },
  };
}

describe('the tracker host', () => {
  it('shows the structural fallback first, then debounces changes into one model call and publishes the grouping', async () => {
    const h = harness();
    const before = h.tracker.snapshot();
    expect(before.enabled).toBe(true);
    expect(before.fallback).toBe(true);
    expect(before.stale).toBe(true);
    expect(before.updatedAt).toBeNull();
    expect(before.goals.map((goal) => goal.label)).toEqual(['Should we ship the beta?', 'Fix the login redirect bug']);

    h.tracker.touch();
    await sleep(5);
    h.tracker.touch();
    expect(h.calls).toHaveLength(0);
    await waitFor(() => h.calls.length === 1);
    await waitFor(() => !h.tracker.snapshot().refreshing);
    await waitFor(() => h.trackerEvents().length === 1);

    const call = h.calls[0]!;
    expect(call.system).toContain('Sessions Tracker for howlness');
    expect(call.prompt).toContain('<tracker_input>');
    expect(call.target).toEqual({ backend: 'openrouter', ref: 'openrouter/fastest', thinking: 'low' });
    expect(call.timeoutMs).toBe(15_000);
    const input = JSON.parse(call.prompt.replace(/^<tracker_input>\n/, '').replace(/\n<\/tracker_input>$/, '')) as {
      sessions: Array<{ id: string; title: string }>;
    };
    expect(input.sessions.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(input.sessions[0]?.title).toBe('Should we ship the beta?');

    const after = h.tracker.snapshot();
    expect(after).toMatchObject({
      version: 1,
      backend: 'openrouter',
      model: 'openrouter/fastest',
      fallback: false,
      stale: false,
      goals: [{ label: 'Ship the beta', sessionIds: ['a', 'b'] }],
    });
    expect(after.refreshing).toBeUndefined();
    expect(after.updatedAt).toBe(iso(AT));
    expect(h.trackerEvents()).toHaveLength(1);
    expect(h.trackerEvents()[0]?.tracker?.goals[0]?.label).toBe('Ship the beta');

    const saved = JSON.parse(fs.readFileSync(h.file, 'utf8')) as { goals: Array<{ label: string }>; activity: Record<string, string> };
    expect(saved.goals[0]?.label).toBe('Ship the beta');
    expect(saved.activity).toEqual({});

    // A fresh tracker on the same file shows the saved grouping as fresh, without calling the model on open.
    h.tracker.dispose();
    const second = new SessionTracker({
      hub: {
        publish: () => undefined,
        subscribe: () => () => undefined,
      },
      settings: { get: () => settingsFor('openrouter') },
      port: {
        facts: () => [fact('a', { state: 'needs', title: 'Should we ship the beta?' }), fact('b', { title: 'Fix the login redirect bug' })],
        isTracked: () => true,
        resolveModel: async () => ({ backend: 'openrouter', ref: 'openrouter/fastest', thinking: 'low' }),
        runModel: async () => { throw new Error('must not call the model while fresh'); },
        addRemoveListener: () => () => undefined,
        now: () => AT,
      },
      file: h.file,
      debounceMs: 5,
      staleMs: 1000,
    });
    cleanups.push(() => second.dispose());
    const reopened = second.requestRefresh(false);
    expect(reopened.stale).toBe(false);
    expect(reopened.fallback).toBe(false);
    expect(reopened.goals[0]?.label).toBe('Ship the beta');
    await sleep(20);
  });

  it('uses the configured model and effort, and the longer timeout on Copilot', async () => {
    const h = harness({
      settings: settingsFor('openrouter', { model: 'mock/mock-alt', thinking: 'high' }),
      answer: JSON.stringify({ goals: [{ label: 'Grouped together', sessionIds: ['a', 'b'] }] }),
    });
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 1);
    expect(h.calls[0]?.target).toEqual({ backend: 'openrouter', ref: 'mock/mock-alt', thinking: 'high' });

    h.setSettings(settingsFor('copilot', { model: 'copilot/gpt-5', thinking: 'medium' }));
    h.tracker.settingsChanged();
    await waitFor(() => h.calls.length === 2);
    await waitFor(() => h.trackerEvents().length >= 3);
    expect(h.calls[1]?.target).toEqual({ backend: 'copilot', ref: 'copilot/gpt-5', thinking: 'medium' });
    expect(h.calls[1]?.timeoutMs).toBe(30_000);
    expect(h.tracker.snapshot().backend).toBe('copilot');
  });

  it('keeps the last good grouping when a refresh fails or answers garbage, and publishes nothing', async () => {
    const h = harness();
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 1);
    const good = h.tracker.snapshot();

    h.setAnswer(() => {
      throw new Error('provider unavailable');
    });
    h.tracker.requestRefresh(true);
    await waitFor(() => h.calls.length === 2);
    await waitFor(() => !h.tracker.snapshot().refreshing);
    expect(h.tracker.snapshot().goals).toEqual(good.goals);
    expect(h.tracker.snapshot().updatedAt).toBe(good.updatedAt);
    expect(h.trackerEvents()).toHaveLength(1);

    h.setAnswer('the model wrote prose instead of JSON');
    h.tracker.requestRefresh(true);
    await waitFor(() => h.calls.length === 3);
    await waitFor(() => !h.tracker.snapshot().refreshing);
    expect(h.tracker.snapshot().goals).toEqual(good.goals);
    expect(h.trackerEvents()).toHaveLength(1);

    // A later good answer replaces it.
    h.setAnswer(JSON.stringify({ goals: [{ label: 'A better label', sessionIds: ['a', 'b'] }] }));
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 2);
    expect(h.tracker.snapshot().goals[0]?.label).toBe('A better label');
  });

  it('keeps the last grouping when no tracker model is available and does not call out', async () => {
    const h = harness({ unavailableModel: true });
    h.tracker.requestRefresh(true);
    await sleep(30);
    expect(h.calls).toHaveLength(0);
    expect(h.trackerEvents()).toHaveLength(0);
    expect(h.tracker.snapshot().fallback).toBe(true);
    expect(h.tracker.snapshot().goals).toHaveLength(2);
  });

  it('refreshes on open only when dirty or older than the stale time, and when forced', async () => {
    const h = harness({ staleMs: 1000 });
    const opening = h.tracker.requestRefresh(false);
    expect(opening.stale).toBe(true);
    expect(opening.refreshing).toBe(true);
    await waitFor(() => h.trackerEvents().length === 1);
    expect(h.calls).toHaveLength(1);
    expect(h.tracker.snapshot().stale).toBe(false);

    // Fresh map: opening does not call the model again.
    const fresh = h.tracker.requestRefresh(false);
    expect(fresh.stale).toBe(false);
    expect(fresh.refreshing).toBeUndefined();
    await sleep(20);
    expect(h.calls).toHaveLength(1);

    // Still fresh well within the stale time.
    h.advance(500);
    h.tracker.requestRefresh(false);
    await sleep(20);
    expect(h.calls).toHaveLength(1);

    // Older than the stale time: open starts a refresh and shows the old map meanwhile.
    h.advance(600);
    expect(h.tracker.snapshot().stale).toBe(true);
    h.setAnswer(JSON.stringify({ goals: [{ label: 'Refreshed label', sessionIds: ['a', 'b'] }] }));
    const old = h.tracker.requestRefresh(false);
    expect(old.refreshing).toBe(true);
    expect(old.goals[0]?.label).toBe('Ship the beta');
    await waitFor(() => h.calls.length === 2);
    await waitFor(() => h.trackerEvents().length === 2);
    expect(h.tracker.snapshot().stale).toBe(false);
    expect(h.tracker.snapshot().updatedAt).toBe(iso(AT + 1100));
    expect(h.tracker.snapshot().goals[0]?.label).toBe('Refreshed label');

    // Force refreshes even when fresh.
    h.setAnswer(JSON.stringify({ goals: [{ label: 'Forced label', sessionIds: ['a', 'b'] }] }));
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 3);
    expect(h.calls).toHaveLength(3);
    expect(h.tracker.snapshot().goals[0]?.label).toBe('Forced label');
  });

  it('marks the map stale and refreshes when the setting changes, and stops calling when switched off', async () => {
    const h = harness();
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 1);

    h.setSettings(settingsFor('openrouter', { model: 'mock/mock-alt', thinking: 'high' }));
    h.tracker.settingsChanged();
    expect(h.tracker.snapshot().stale).toBe(true);
    expect(h.trackerEvents().at(-1)?.tracker?.stale).toBe(true);
    await waitFor(() => h.calls.length === 2);
    await waitFor(() => h.trackerEvents().length === 3);
    expect(h.calls[1]?.target).toEqual({ backend: 'openrouter', ref: 'mock/mock-alt', thinking: 'high' });
    expect(h.tracker.snapshot().stale).toBe(false);

    h.setSettings(settingsFor('openrouter', { model: 'mock/mock-alt', thinking: 'high', enabled: false }));
    h.tracker.settingsChanged();
    expect(h.tracker.snapshot().enabled).toBe(false);
    expect(h.tracker.snapshot().stale).toBe(false);
    expect(h.trackerEvents().at(-1)?.tracker?.enabled).toBe(false);
    h.tracker.touch();
    await sleep(45);
    expect(h.calls).toHaveLength(2);
    expect(h.trackerEvents().at(-1)?.tracker?.enabled).toBe(false);

    h.setSettings(settingsFor('openrouter', { model: 'mock/mock-alt', thinking: 'high', enabled: true }));
    h.tracker.settingsChanged();
    expect(h.tracker.snapshot().enabled).toBe(true);
    expect(h.tracker.snapshot().stale).toBe(true);
    await waitFor(() => h.calls.length === 3);
    await waitFor(() => h.tracker.snapshot().stale === false);
  });

  it('records message and turn-end activity for tracked sessions, keeps it across restarts and drops idle ones', async () => {
    const old = fact('old', {
      title: 'Old idle session',
      createdAt: iso(AT - 5 * HOUR),
      updatedAt: iso(AT - 5 * HOUR),
      lastTurnEndedAt: iso(AT - 5 * HOUR),
    });
    const recent = fact('recent', { title: 'Recent session', createdAt: iso(AT - HOUR) });
    const working = fact('working', { title: 'Working session', state: 'running', createdAt: iso(AT - 10 * HOUR), lastTurnEndedAt: iso(AT - 10 * HOUR), updatedAt: iso(AT - 10 * HOUR) });
    const h = harness({
      facts: [old, recent, working],
      debounceMs: 100_000,
      answer: (input) => {
        const inputJson = JSON.parse(input.prompt.replace(/^<tracker_input>\n/, '').replace(/\n<\/tracker_input>$/, '')) as { sessions: Array<{ id: string }> };
        return JSON.stringify({ goals: inputJson.sessions.map((entry) => ({ label: `Goal ${entry.id}`, sessionIds: [entry.id] })) });
      },
    });
    // Only the recent and working sessions are in the window at first.
    expect(h.tracker.snapshot().goals.map((goal) => goal.sessionIds[0]).sort()).toEqual(['recent', 'working']);

    // A user message wakes the old session again.
    h.emit({ type: 'message.user', sessionId: 'old', seq: 1, at: iso(AT) } as EngineEvent);
    expect(h.tracker.snapshot().goals.flatMap((goal) => goal.sessionIds).sort()).toEqual(['old', 'recent', 'working']);

    // Refresh saves the activity map with the grouping.
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 1);
    const saved = JSON.parse(fs.readFileSync(h.file, 'utf8')) as { activity: Record<string, string> };
    expect(saved.activity.old).toBe(iso(AT));

    // A fresh tracker loads the activity and still shows the old session.
    h.tracker.dispose();
    const second = new SessionTracker({
      hub: { publish: () => undefined, subscribe: () => () => undefined },
      settings: { get: () => settingsFor('openrouter') },
      port: {
        facts: () => [old, recent, working],
        isTracked: () => true,
        resolveModel: async () => ({ backend: 'openrouter', ref: 'openrouter/fastest', thinking: 'low' }),
        runModel: async () => ({ text: JSON.stringify({ goals: [] }) }),
        addRemoveListener: () => () => undefined,
        now: () => AT,
      },
      file: h.file,
      debounceMs: 100_000,
      windowMs: 4 * HOUR,
    });
    cleanups.push(() => second.dispose());
    expect(second.snapshot().goals.flatMap((goal) => goal.sessionIds).sort()).toEqual(['old', 'recent', 'working']);

    // Five hours later the old and recent sessions fall out of the window; the working one stays.
    const later = new SessionTracker({
      hub: { publish: () => undefined, subscribe: () => () => undefined },
      settings: { get: () => settingsFor('openrouter') },
      port: {
        facts: () => [old, recent, working],
        isTracked: () => true,
        resolveModel: async () => ({ backend: 'openrouter', ref: 'openrouter/fastest', thinking: 'low' }),
        runModel: async () => ({ text: JSON.stringify({ goals: [] }) }),
        addRemoveListener: () => () => undefined,
        now: () => AT + 5 * HOUR,
      },
      file: h.file,
      debounceMs: 100_000,
      windowMs: 4 * HOUR,
    });
    cleanups.push(() => later.dispose());
    expect(later.snapshot().goals.flatMap((goal) => goal.sessionIds)).toEqual(['working']);
  });

  it('writes an empty grouping after all sessions end, and forgets activity of removed sessions', async () => {
    const h = harness();
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 1);
    h.setFacts([]);
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 2);
    const empty = h.tracker.snapshot();
    expect(empty.goals).toEqual([]);
    expect(empty.fallback).toBe(false);
    expect(empty.updatedAt).toBe(iso(AT));

    h.setFacts([
      fact('a', { createdAt: iso(AT - 5 * HOUR), updatedAt: iso(AT - 5 * HOUR), lastTurnEndedAt: iso(AT - 5 * HOUR) }),
      fact('b'),
    ]);
    h.emit({ type: 'run.end', sessionId: 'a', seq: 2, at: iso(AT) } as EngineEvent);
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 3);
    expect(JSON.parse(fs.readFileSync(h.file, 'utf8')).activity.a).toBe(iso(AT));
    h.touchActivity('a');
    expect(h.tracker.snapshot().goals.flatMap((goal) => goal.sessionIds)).not.toContain('a');
  });

  it('keeps the previous labels of sessions whose facts did not change in the next prompt', async () => {
    const h = harness();
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 1);
    h.setAnswer(JSON.stringify({ goals: [{ label: 'Ship the beta', sessionIds: ['a', 'b'] }] }));
    h.tracker.requestRefresh(true);
    await waitFor(() => h.calls.length === 2);
    await waitFor(() => h.trackerEvents().length === 2);
    const input = JSON.parse(h.calls[1]!.prompt.replace(/^<tracker_input>\n/, '').replace(/\n<\/tracker_input>$/, '')) as {
      sessions: Array<{ previousGoal: string | null }>;
    };
    expect(input.sessions.map((entry) => entry.previousGoal)).toEqual(['Ship the beta', 'Ship the beta']);
  });

  it('drops the hidden flag’s sessions quietly and ignores changes to hidden runs', async () => {
    const h = harness({ debounceMs: 100_000 });
    h.emit({ type: 'session.updated', sessionId: 'hidden', seq: 1, at: iso(AT), session: { id: 'hidden', hookRun: { hookId: 'x', hookName: 'x', sessionId: null } } } as unknown as EngineEvent);
    expect(h.tracker.snapshot().stale).toBe(true); // initial state is stale anyway
    h.tracker.requestRefresh(true);
    await waitFor(() => h.trackerEvents().length === 1);
    expect(h.tracker.snapshot().stale).toBe(false);
    h.emit({ type: 'session.updated', sessionId: 'hidden', seq: 2, at: iso(AT), session: { id: 'hidden', hookRun: { hookId: 'x', hookName: 'x', sessionId: null } } } as unknown as EngineEvent);
    h.emit({ type: 'session.updated', sessionId: 'side', seq: 3, at: iso(AT), session: { id: 'side', sideOf: 'a' } } as unknown as EngineEvent);
    h.emit({ type: 'session.updated', sessionId: 'child', seq: 4, at: iso(AT), session: { id: 'child', parentId: 'a' } } as unknown as EngineEvent);
    expect(h.tracker.snapshot().stale).toBe(false);
    // A visible session change marks it stale and schedules.
    h.emit({ type: 'session.updated', sessionId: 'a', seq: 5, at: iso(AT), session: { id: 'a' } } as unknown as EngineEvent);
    expect(h.tracker.snapshot().stale).toBe(true);
  });
});
