import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import {
  actionRunState,
  MERGED_CHECK,
  supersededSessions,
  CHANGE_SLACK_MS,
  CODE_CHECKS,
  checkNames,
  checksToRun,
  checksToStart,
  checkStates,
  displayedChecks,
  lastFinishedRuns,
  branchOfStatus,
  moveCheck,
  orderChecks,
  readCodeChange,
} from '../../src/features/openspec/checks.js';
import { STAGES, type StageChange } from '../../src/features/openspec/stages.js';
import { tempDir } from '../helpers/tmp.js';

const T0 = Date.parse('2026-12-08T10:00:00Z');

const session = (id: string, stage: string | null, state: SessionSummary['state'], updatedAt: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 's', title: id, kind: 'work', state, createdAt: new Date(T0 - 60_000).toISOString(), updatedAt: new Date(updatedAt).toISOString(),
  cwd: '.', costUsd: 0, tokens: 0, openspec: { change: 'c', stage }, ...extra,
});

const applying: StageChange = { name: 'c', step: 3, tasks: { done: 1, total: 4 }, artifacts: ['proposal', 'design', 'tasks'], files: [] };

describe('check names', () => {
  it('come from the stages flagged as checks, in stage order', () => {
    expect(CODE_CHECKS).toEqual(['E2E Validation', 'Code review', 'Code quality']);
    // A custom check stage (Phase 4) joins by setting the flag.
    expect(checkNames([...STAGES, { ...STAGES[0]!, name: 'SonarQube', check: true }])).toEqual(['E2E Validation', 'Code review', 'Code quality', 'SonarQube']);
  });
});

describe('actionRunState', () => {
  const last = { at: T0, sessionId: 'r1' };

  it('is never before a check ran, and null/ran for other actions', () => {
    expect(actionRunState('Code review', null)).toEqual({ kind: 'never' });
    expect(actionRunState('Apply', null)).toBeNull();
    expect(actionRunState('Apply', last)).toEqual({ kind: 'ran', at: new Date(T0).toISOString(), sessionId: 'r1' });
  });

  it('is fresh when nothing changed after the run, inside the slack too', () => {
    expect(actionRunState('Code review', last, [])).toMatchObject({ kind: 'fresh', sessionId: 'r1' });
    expect(actionRunState('Code review', last, [{ name: 'repo', changedAt: T0 - 60_000 }])).toMatchObject({ kind: 'fresh' });
    expect(actionRunState('Code review', last, [{ name: 'repo', changedAt: T0 + CHANGE_SLACK_MS }])).toMatchObject({ kind: 'fresh' });
  });

  it('is stale when the code changed after the run plus the slack, naming the places and the newest time', () => {
    expect(actionRunState('E2E Validation', last, [{ name: 'repo', changedAt: T0 + CHANGE_SLACK_MS + 1 }])).toMatchObject({ kind: 'stale', sources: ['repo'], sessionId: 'r1' });
    const state = actionRunState('Code quality', last, [
      { name: 'repo', changedAt: T0 + CHANGE_SLACK_MS + 1 },
      { name: 'other', changedAt: T0 + 60_000 },
      { name: 'old', changedAt: T0 - 1 },
    ]);
    expect(state).toEqual({
      kind: 'stale', at: new Date(T0).toISOString(), sessionId: 'r1',
      changedAt: new Date(T0 + 60_000).toISOString(), sources: ['repo', 'other'],
    });
  });
});

describe('lastFinishedRuns', () => {
  it('takes the newest finished session per stage, archived ones included, running ones not', () => {
    const runs = lastFinishedRuns([
      session('old', 'Code review', 'idle', T0),
      session('archived', 'Code review', 'idle', T0 + 1000, { archivedAt: new Date(T0 + 2000).toISOString() }),
      session('busy', 'Code review', 'running', T0 + 9000),
      session('asking', 'Code quality', 'idle', T0 + 9000, { hasQuestions: true, state: 'needs' }),
      session('orch', null, 'idle', T0 + 9000),
    ]);
    expect(runs.get('Code review')).toEqual({ at: T0 + 1000, sessionId: 'archived' });
    expect(runs.has('Code quality')).toBe(false);
    expect(runs.size).toBe(1);
  });

  it('does not count a failed or stopped run', () => {
    const runs = lastFinishedRuns([
      session('failed', 'Code review', 'error', T0),
      session('stopped', 'Code quality', 'interrupted', T0),
    ]);
    expect(runs.size).toBe(0);
  });

  it('times a run by when its last turn ended, not by a later rename or archive', () => {
    const renamed = session('cr', 'Code review', 'idle', T0 + 600_000, { lastTurnEndedAt: new Date(T0).toISOString(), archivedAt: new Date(T0 + 600_000).toISOString() });
    const run = lastFinishedRuns([renamed]).get('Code review')!;
    expect(run.at).toBe(T0);
    expect(actionRunState('Code review', run, [{ name: 'repo', changedAt: T0 + 60_000 }])).toMatchObject({ kind: 'stale' });
  });
});

describe('checkStates', () => {
  const pair = ['Code quality', 'Code review'];
  const iso = (ms: number) => new Date(ms).toISOString();

  it('is empty until there is code to check, and once the change is archived', () => {
    expect(checkStates({ ...applying, step: 2 }, [])).toEqual([]);
    expect(checkStates({ ...applying, allDone: true, step: 5 }, [])).toEqual([]);
    expect(checkStates(null, [])).toEqual([]);
  });

  it('offers one check for both code stages, quality first, after E2E Validation as its own row', () => {
    const checks = checkStates(applying, []);
    expect(checks.map((check) => check.name)).toEqual(['E2E Validation', MERGED_CHECK]);
    expect(checks[0]).toMatchObject({ name: 'E2E Validation', icon: '🧪', run: { kind: 'never' }, enabled: true, running: null });
    expect(checks[0]!.stages).toBeUndefined();
    expect(checks[1]).toMatchObject({ name: 'Code Review', icon: '🔍✨', stages: pair, stagesDone: 0, run: { kind: 'never' }, enabled: true, running: null });
  });

  it('is one operation: what the fixer changed inside it does not make its review stale', () => {
    const operation = { id: 'op', startedAt: iso(T0), endedAt: iso(T0 + 120_000), stages: pair, done: [...pair] };
    const sessions = [
      session('cq', 'Code quality', 'idle', T0 + 100_000, { lastTurnEndedAt: iso(T0 + 100_000) }),
      session('cr', 'Code review', 'idle', T0 + 120_000, { lastTurnEndedAt: iso(T0 + 120_000) }),
    ];
    // The fixer wrote code at T0+60s, inside the operation: the pair stays fresh and the review's session is the result.
    const inside = checkStates(applying, sessions, [{ name: 'repo', changedAt: T0 + 60_000 }], [], CODE_CHECKS, STAGES, [], [operation]);
    expect(inside.map((check) => check.name)).toEqual(['E2E Validation', MERGED_CHECK]);
    expect(inside[1]!.run).toMatchObject({ kind: 'fresh', sessionId: 'cr' });
    expect(inside[1]!.stagesDone).toBe(2);
    // A code change after the operation finished marks the whole check out of date.
    const later = checkStates(applying, sessions, [{ name: 'repo', changedAt: T0 + 180_000 }], [], CODE_CHECKS, STAGES, [], [operation]);
    expect(later[1]!.run).toMatchObject({ kind: 'stale', sources: ['repo'], sessionId: 'cr' });
  });

  it('does not read an operation that ended without both halves as an up-to-date run', () => {
    // The fixer was stopped before the review started: the operation closed early and is no run to judge the pair by.
    const operation = { id: 'op', startedAt: iso(T0 + 200_000), endedAt: iso(T0 + 260_000), stages: pair, done: [] as string[] };
    const sessions = [
      session('cq', 'Code quality', 'interrupted', T0 + 260_000, { lastTurnEndedAt: iso(T0 + 260_000) }),
      session('cr', 'Code review', 'idle', T0, { lastTurnEndedAt: iso(T0), archivedAt: iso(T0 + 200_000) }),
    ];
    const mergedOf = (checks: ReturnType<typeof checkStates>) => checks.find((check) => check.name === MERGED_CHECK)!;
    const row = mergedOf(checkStates(applying, sessions, [{ name: 'repo', changedAt: T0 + 60_000 }], [], CODE_CHECKS, STAGES, [], [operation]));
    expect(row.run).toMatchObject({ kind: 'stale', at: iso(T0), sessionId: 'cr', sources: ['repo'] });
    expect(row.stagesDone).toBe(1);
    // An operation that ran both halves but ended early (the review was refused) is read the same way.
    const partial = { ...operation, done: ['Code quality'] };
    const second = mergedOf(checkStates(applying, sessions, [{ name: 'repo', changedAt: T0 + 60_000 }], [], CODE_CHECKS, STAGES, [], [partial]));
    expect(second.run).toMatchObject({ kind: 'stale', at: iso(T0), sessionId: 'cr' });
  });

  it('falls back to the later of two separate runs when the change has no operation record', () => {
    const sessions = [
      session('cq', 'Code quality', 'idle', T0, { lastTurnEndedAt: iso(T0) }),
      session('cr', 'Code review', 'idle', T0 + 10_000, { lastTurnEndedAt: iso(T0 + 10_000) }),
    ];
    const checks = checkStates(applying, sessions, [{ name: 'repo', changedAt: T0 + 5000 }]);
    const merged = checks.find((check) => check.name === MERGED_CHECK)!;
    expect(merged.run).toMatchObject({ kind: 'fresh', sessionId: 'cr' });
    expect(merged.stagesDone).toBe(2);
  });

  it('shows the half that is running, counts the halves of the operation and cannot start again', () => {
    const operation = { id: 'op', startedAt: iso(T0), endedAt: null, stages: pair, done: ['Code quality'] };
    const [e2e, row] = checkStates(applying, [session('cr', 'Code review', 'running', T0 + 10_000)], [], [], CODE_CHECKS, STAGES, [], [operation]);
    expect(e2e!.name).toBe('E2E Validation');
    expect(row).toMatchObject({ enabled: false, stagesDone: 1, running: { sessionId: 'cr', state: 'running' } });
    expect(row!.waitText).toContain('running');
    // E2E Validation waits for the running check too: the checks run one at a time.
    expect(e2e).toMatchObject({ enabled: false, waitText: expect.stringContaining('waits until Code review finishes') });
    // Waiting for the user counts as running, so the strip says so instead of starting another one.
    const waiting = checkStates(applying, [session('cq', 'Code quality', 'needs', T0)]).find((check) => check.name === MERGED_CHECK);
    expect(waiting).toMatchObject({ enabled: false, running: { sessionId: 'cq', state: 'needs' } });
  });

  it('keeps a custom check stage as its own row beside the merged one', () => {
    const stages = [...STAGES, { ...STAGES[0]!, name: 'SonarQube', check: true }];
    const checks = checkStates(applying, [session('sq1', 'SonarQube', 'idle', T0, { lastTurnEndedAt: iso(T0) })], [], [], checkNames(stages), stages);
    expect(checks.map((check) => check.name)).toEqual(['E2E Validation', MERGED_CHECK, 'SonarQube']);
    expect(checks[2]).toMatchObject({ run: { kind: 'fresh', sessionId: 'sq1' } });
  });
});

describe('supersededSessions', () => {
  const iso = (ms: number) => new Date(ms).toISOString();

  it('takes the finished sessions of the same change and stages, never a running or waiting one, another change or a plain session', () => {
    const sessions = [
      session('old-review', 'Code review', 'idle', T0),
      session('old-quality', 'Code quality', 'idle', T0),
      session('running', 'Code review', 'running', T0),
      session('needs', 'Code quality', 'needs', T0),
      session('other-change', 'Code review', 'idle', T0, { openspec: { change: 'other', stage: 'Code review' } }),
      session('plain', null, 'idle', T0, { openspec: undefined }),
      session('already', 'Code review', 'idle', T0, { archivedAt: iso(T0), lastTurnEndedAt: iso(T0) }),
    ];
    expect(supersededSessions(sessions, 'c', ['Code quality', 'Code review'])).toEqual(['old-review', 'old-quality']);
    expect(supersededSessions(sessions, 'c', ['Code review'])).toEqual(['old-review']);
  });

  it('only replaces a run of the same stage and the same subject: a Runbook for another repo or env is a different run', () => {
    const tagged = (id: string, subject?: string) => session(id, 'Runbook', 'idle', T0, {
      openspec: { change: 'c', stage: 'Runbook', ...(subject ? { subject } : {}) },
    });
    const sessions = [
      tagged('local-ui', 'Local env · planning-ui'),
      tagged('k8s-ui', 'K8s env · planning-ui'),
      tagged('local-api', 'Local env · api'),
    ];
    // The same subject replaces its own older run, never the other repos or the K8s env.
    expect(supersededSessions(sessions, 'c', ['Runbook'], 'Local env · planning-ui')).toEqual(['local-ui']);
    expect(supersededSessions(sessions, 'c', ['Runbook'], 'K8s env · planning-ui')).toEqual(['k8s-ui']);
    // A stage run with no subject (the plain stage start) leaves subject-carrying runs alone.
    expect(supersededSessions(sessions, 'c', ['Runbook'])).toEqual([]);
  });
});

describe('orderChecks and moveCheck', () => {
  it('drops unknown and repeated names and appends missing checks in stage order', () => {
    expect(orderChecks(undefined)).toEqual(['E2E Validation', 'Code review', 'Code quality']);
    expect(orderChecks(['Code quality', 'Code quality', 'Lint'])).toEqual(['Code quality', 'E2E Validation', 'Code review']);
    expect(orderChecks('nope')).toEqual(['E2E Validation', 'Code review', 'Code quality']);
  });

  it('moves a check up or down and stays inside the list', () => {
    expect(moveCheck([], 'Code quality', -1)).toEqual(['E2E Validation', 'Code quality', 'Code review']);
    expect(moveCheck([], 'Code review', -1)).toEqual(['Code review', 'E2E Validation', 'Code quality']);
    expect(moveCheck(['Code quality'], 'Code quality', 1)).toEqual(['E2E Validation', 'Code quality', 'Code review']);
    expect(moveCheck([], 'Missing', 1)).toEqual(['E2E Validation', 'Code review', 'Code quality']);
  });
});

describe('displayed checks and the merged row', () => {
  const stages = [...STAGES, { ...STAGES[0]!, name: 'SonarQube', check: true }];
  const names = checkNames(stages);

  it('collapses the merged pair into one row where the first of its stages stands', () => {
    expect(displayedChecks([], CODE_CHECKS)).toEqual(['E2E Validation', MERGED_CHECK]);
    expect(displayedChecks([], names, stages)).toEqual(['E2E Validation', MERGED_CHECK, 'SonarQube']);
    expect(displayedChecks(['SonarQube', 'Code quality'], names, stages)).toEqual(['SonarQube', MERGED_CHECK, 'E2E Validation']);
  });

  it('reads a saved order holding the merged check name as its two stages, quality first', () => {
    expect(orderChecks(['SonarQube', MERGED_CHECK, 'E2E Validation'], names)).toEqual(['SonarQube', 'Code quality', 'Code review', 'E2E Validation']);
    expect(orderChecks(['SonarQube', 'Code review & quality', 'E2E Validation'], names)).toEqual(['SonarQube', 'Code quality', 'Code review', 'E2E Validation']);
    // Without both stages in this folder there is no merged check: the name is unknown and dropped.
    expect(orderChecks([MERGED_CHECK, 'SonarQube'], ['E2E Validation', 'SonarQube'])).toEqual(['SonarQube', 'E2E Validation']);
  });

  it('resolves the orders a row move saves to the rows the strip drew', () => {
    const rows = (order: string[]) => checkStates(applying, [], [], order, names, stages).map((check) => check.name);
    expect(rows([])).toEqual(['E2E Validation', MERGED_CHECK, 'SonarQube']);
    // The merged row moved up: the pair sits where the row is, quality first.
    expect(rows(['Code quality', 'Code review', 'E2E Validation', 'SonarQube'])).toEqual([MERGED_CHECK, 'E2E Validation', 'SonarQube']);
    // The merged row moved down, or SonarQube moved up past it: the pair stands last, still one row.
    expect(rows(['E2E Validation', 'SonarQube', 'Code quality', 'Code review'])).toEqual(['E2E Validation', 'SonarQube', MERGED_CHECK]);
    // A saved order holding the merged check's own name lands the row the same way.
    expect(rows([MERGED_CHECK, 'E2E Validation', 'SonarQube'])).toEqual([MERGED_CHECK, 'E2E Validation', 'SonarQube']);
    expect(rows(['SonarQube', MERGED_CHECK])).toEqual(['SonarQube', MERGED_CHECK, 'E2E Validation']);
  });
});

describe('checksToStart', () => {
  const stages = [...STAGES, { ...STAGES[0]!, name: 'SonarQube', check: true }];
  const names = checkNames(stages);

  it('starts the merged check as its pair, quality first, beside the other picked checks in the strip order', () => {
    expect(checksToStart([], [MERGED_CHECK, 'SonarQube'], names, stages)).toEqual(['Code quality', 'Code review', 'SonarQube']);
    expect(checksToStart(['SonarQube'], [MERGED_CHECK, 'SonarQube'], names, stages)).toEqual(['SonarQube', 'Code quality', 'Code review']);
    expect(checksToStart([], [MERGED_CHECK], names, stages)).toEqual(['Code quality', 'Code review']);
    expect(checksToStart([], ['SonarQube', MERGED_CHECK, 'E2E Validation'], names, stages)).toEqual(['E2E Validation', 'Code quality', 'Code review', 'SonarQube']);
  });

  it('keeps a half picked by its own stage name on its own, in the saved order', () => {
    expect(checksToStart([], ['Code review', 'Code quality'], names, stages)).toEqual(['Code review', 'Code quality']);
    expect(checksToStart(['Code quality'], ['Code review', 'Code quality'], names, stages)).toEqual(['Code quality', 'Code review']);
    expect(checksToStart([], ['Code quality', 'SonarQube'], names, stages)).toEqual(['Code quality', 'SonarQube']);
  });

  it('takes the legacy merged name as the merged check', () => {
    expect(checksToStart([], ['Code review & quality', 'SonarQube'], names, stages)).toEqual(['Code quality', 'Code review', 'SonarQube']);
  });
});

describe('readCodeChange', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const git = (cwd: string, args: string[], date?: string) => execFileSync('git', args, {
    cwd,
    windowsHide: true,
    env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
    stdio: 'pipe',
  });
  const write = (dir: string, file: string, text: string, mtime?: Date) => {
    const full = path.join(dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    if (mtime) fs.utimesSync(full, mtime, mtime);
  };
  const repo = () => {
    const dir = tempDir('openspec-checks-');
    dirs.push(dir);
    git(dir, ['init', '-q', '-b', 'main']);
    git(dir, ['config', 'core.autocrlf', 'false']);
    return dir;
  };

  it('uses the last commit that touched the code, ignoring commits to openspec/ only', async () => {
    const dir = repo();
    write(dir, 'src/app.ts', 'one\n');
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'code'], '2026-12-08T10:00:00Z');
    write(dir, 'openspec/changes/c/tasks.md', '- [x] 1\n');
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'tick'], '2026-12-08T11:00:00Z');
    const reading = await readCodeChange(dir, 'store');
    expect(reading).toMatchObject({ name: 'store', changedAt: '2026-12-08T10:00:00.000Z', error: null });
    expect(reading.what).toMatch(/^commit [0-9a-f]{7}$/);
    expect(reading.ms).toBe(Date.parse('2026-12-08T10:00:00Z'));
  });

  it('counts uncommitted and untracked files by their mtime, but not under openspec/', async () => {
    const dir = repo();
    write(dir, 'src/app.ts', 'one\n');
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'code'], '2026-12-08T10:00:00Z');
    write(dir, 'openspec/changes/c/design.md', 'edited\n', new Date('2026-12-08T13:00:00Z'));
    write(dir, 'src/new.ts', 'new\n', new Date('2026-12-08T12:00:00Z'));
    write(dir, 'src/app.ts', 'two\n', new Date('2026-12-08T11:00:00Z'));
    const reading = await readCodeChange(dir);
    expect(reading.changedAt).toBe('2026-12-08T12:00:00.000Z');
    expect(reading.what).toBe('src/new.ts');
  });

  it('reports the branch, HEAD and the uncommitted files (not those under openspec/)', async () => {
    const dir = repo();
    write(dir, 'src/app.ts', 'one\n');
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'code'], '2026-12-08T10:00:00Z');
    const head = git(dir, ['rev-parse', 'HEAD']).toString().trim();
    expect(await readCodeChange(dir)).toMatchObject({ branch: 'main', commit: head, dirty: 0, dirtyFiles: [] });
    write(dir, 'src/app.ts', 'two\n');
    write(dir, 'src/new.ts', 'new\n');
    write(dir, 'openspec/changes/c/design.md', 'edited\n');
    const dirty = await readCodeChange(dir);
    expect(dirty.dirty).toBe(2);
    expect([...dirty.dirtyFiles].sort()).toEqual(['src/app.ts', 'src/new.ts']);
    git(dir, ['checkout', '-q', '--detach']);
    expect((await readCodeChange(dir)).branch).toBeNull();
  });

  it('reads the branch of a repo with no commit yet', async () => {
    const dir = repo();
    expect(await readCodeChange(dir)).toMatchObject({ branch: 'main', commit: null, dirty: 0 });
  });

  it('dates a deleted file by its folder, and says when the folder is not a git repo', async () => {
    const dir = repo();
    write(dir, 'src/gone.ts', 'x\n');
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'code'], '2026-12-08T10:00:00Z');
    fs.rmSync(path.join(dir, 'src/gone.ts'));
    fs.utimesSync(path.join(dir, 'src'), new Date('2026-12-08T14:00:00Z'), new Date('2026-12-08T14:00:00Z'));
    expect((await readCodeChange(dir)).changedAt).toBe('2026-12-08T14:00:00.000Z');

    const plain = tempDir('openspec-plain-');
    dirs.push(plain);
    // The temp folder sits inside this repository: stop git from finding it above.
    const ceiling = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = path.dirname(plain);
    try {
      const outside = await readCodeChange(plain);
      expect(outside).toMatchObject({ changedAt: null, ms: null });
      expect(outside.error).toMatch(/not a git repo/);
    } finally {
      if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = ceiling;
    }
  });
});

describe('branchOfStatus', () => {
  it('reads the branch out of the status header', () => {
    expect(branchOfStatus('main...origin/main [ahead 1]')).toBe('main');
    expect(branchOfStatus('feat/x')).toBe('feat/x');
    expect(branchOfStatus('No commits yet on main')).toBe('main');
    expect(branchOfStatus('HEAD (no branch)')).toBeNull();
  });
});
