import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChangeReviewRun, SessionSummary } from '@howlness/protocol';
import {
  actionRunState,
  supersededSessions,
  CHANGE_SLACK_MS,
  CODE_CHECKS,
  checkNames,
  checksToRun,
  checkStates,
  lastCheckRuns,
  lastFinishedRuns,
  branchOfStatus,
  readCodeChange,
} from '../../src/features/openspec/checks.js';
import { CHECKS_STAGE, STAGES, type StageChange } from '../../src/features/openspec/stages.js';
import { tempDir } from '../helpers/tmp.js';

const T0 = Date.parse('2026-12-08T10:00:00Z');

const session = (id: string, stage: string | null, state: SessionSummary['state'], updatedAt: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 's', title: id, kind: 'work', state, createdAt: new Date(T0 - 60_000).toISOString(), updatedAt: new Date(updatedAt).toISOString(),
  cwd: '.', costUsd: 0, tokens: 0, openspec: { change: 'c', stage }, ...extra,
});

const applying: StageChange = { name: 'c', step: 3, tasks: { done: 1, total: 4 }, artifacts: ['proposal', 'design', 'tasks'], files: [] };

describe('check names', () => {
  it('come from the stages flagged as checks, in stage order', () => {
    expect(CODE_CHECKS).toEqual(['E2E Validation', 'Code review', 'Code security', 'Code quality']);
    // A custom check stage (Phase 4) joins by setting the flag.
    expect(checkNames([...STAGES, { ...STAGES[0]!, name: 'SonarQube', check: true }])).toEqual(['E2E Validation', 'Code review', 'Code security', 'Code quality', 'SonarQube']);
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
  const iso = (ms: number) => new Date(ms).toISOString();
  const record = (stage: string, endedAt: number, extra: Partial<ChangeReviewRun> = {}): ChangeReviewRun => ({
    sessionId: 'k', stage, startedAt: iso(endedAt - 60_000), endedAt: iso(endedAt), code: [], status: 'findings', counts: { high: 1, medium: 0, low: 2 }, report: 'checks-20261208-1000.md', ...extra,
  });

  it('is empty until there is code to check, and once the change is archived', () => {
    expect(checkStates({ ...applying, step: 2 }, [])).toEqual([]);
    expect(checkStates({ ...applying, allDone: true, step: 5 }, [])).toEqual([]);
    expect(checkStates(null, [])).toEqual([]);
  });

  it('has one row per check in stage order, each never run and able to start', () => {
    const checks = checkStates(applying, []);
    expect(checks.map((check) => check.name)).toEqual(CODE_CHECKS);
    expect(checks[0]).toMatchObject({ name: 'E2E Validation', icon: '🧪', run: { kind: 'never' }, result: null, enabled: true, running: null });
    expect(checks.find((check) => check.name === 'Code security')).toMatchObject({ icon: '🛡️', enabled: true });
  });

  it('reads each check of a Checks run from its record: when it ended and what it found', () => {
    const records = [record('Code review', T0), record('Code security', T0, { status: 'pass', counts: { high: 0, medium: 0, low: 0 } })];
    const sessions = [session('k', CHECKS_STAGE, 'idle', T0, { lastTurnEndedAt: iso(T0), openspec: { change: 'c', stage: CHECKS_STAGE, checks: ['Code review', 'Code security'] } })];
    const checks = checkStates(applying, sessions, [{ name: 'repo', changedAt: T0 - 1000 }], CODE_CHECKS, STAGES, records);
    const by = (name: string) => checks.find((check) => check.name === name)!;
    expect(by('Code review')).toMatchObject({ run: { kind: 'fresh', sessionId: 'k' }, result: { status: 'findings', counts: { high: 1, medium: 0, low: 2 }, report: 'checks-20261208-1000.md' } });
    expect(by('Code security').result).toMatchObject({ status: 'pass' });
    expect(by('Code quality')).toMatchObject({ run: { kind: 'never' }, result: null });
    // Code written after the run makes the check out of date; its last result stays on the row.
    const later = checkStates(applying, sessions, [{ name: 'repo', changedAt: T0 + CHANGE_SLACK_MS + 1 }], CODE_CHECKS, STAGES, records);
    expect(later.find((check) => check.name === 'Code review')).toMatchObject({ run: { kind: 'stale', sources: ['repo'] }, result: { status: 'findings' } });
  });

  it('does not count a check that failed or was stopped as a run, but still shows what happened', () => {
    const records = [record('Code review', T0, { status: 'failed', counts: { high: 0, medium: 0, low: 0 } })];
    const [row] = checkStates(applying, [], [], ['Code review'], STAGES, records);
    expect(row).toMatchObject({ run: { kind: 'never' }, result: { status: 'failed' } });
  });

  it('takes the newer of a stage session from before and a Checks run', () => {
    const sessions = [session('cr', 'Code review', 'idle', T0, { lastTurnEndedAt: iso(T0) })];
    expect(lastCheckRuns(sessions, [record('Code review', T0 + 5000)]).get('Code review')).toEqual({ at: T0 + 5000, sessionId: 'k' });
    expect(lastCheckRuns(sessions, [record('Code review', T0 - 5000)]).get('Code review')).toEqual({ at: T0, sessionId: 'cr' });
  });

  it('marks the checks a live Checks session runs as running, and lets the others start beside it', () => {
    const live = session('k', CHECKS_STAGE, 'running', T0, { openspec: { change: 'c', stage: CHECKS_STAGE, checks: ['Code review'] } });
    const checks = checkStates(applying, [live]);
    expect(checks.find((check) => check.name === 'Code review')).toMatchObject({ enabled: false, running: { sessionId: 'k', state: 'running' }, waitText: 'Code review is already running' });
    expect(checks.find((check) => check.name === 'Code security')).toMatchObject({ enabled: true, running: null });
    expect(checksToRun(checks).map((check) => check.name)).toEqual(['E2E Validation', 'Code security', 'Code quality']);
    // Waiting for the user counts as running.
    const asking = checkStates(applying, [{ ...live, state: 'needs', hasQuestions: true }]);
    expect(asking.find((check) => check.name === 'Code review')!.running).toEqual({ sessionId: 'k', state: 'needs' });
  });

  it('keeps a custom check stage as its own row', () => {
    const stages = [...STAGES, { ...STAGES[0]!, name: 'SonarQube', check: true }];
    const checks = checkStates(applying, [session('sq1', 'SonarQube', 'idle', T0, { lastTurnEndedAt: iso(T0) })], [], checkNames(stages), stages);
    expect(checks.map((check) => check.name)).toEqual([...CODE_CHECKS, 'SonarQube']);
    expect(checks.at(-1)).toMatchObject({ run: { kind: 'fresh', sessionId: 'sq1' } });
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
