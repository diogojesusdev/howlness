import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import {
  actionRunState,
  CHANGE_SLACK_MS,
  CODE_CHECKS,
  checkNames,
  checksToRun,
  checkStates,
  lastFinishedRuns,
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
    expect(CODE_CHECKS).toEqual(['Code review', 'Code quality']);
    // A custom check stage (Phase 4) joins by setting the flag.
    expect(checkNames([...STAGES, { ...STAGES[0]!, name: 'SonarQube', check: true }])).toEqual(['Code review', 'Code quality', 'SonarQube']);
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
  it('is empty until there is code to check, and once the change is archived', () => {
    expect(checkStates({ ...applying, step: 2 }, [])).toEqual([]);
    expect(checkStates({ ...applying, allDone: true, step: 5 }, [])).toEqual([]);
    expect(checkStates(null, [])).toEqual([]);
  });

  it('reports each check in the saved order with its run state, enabled flag and running session', () => {
    const sessions = [
      session('cr', 'Code review', 'idle', T0),
      session('cq', 'Code quality', 'running', T0 + 1000),
    ];
    const checks = checkStates(applying, sessions, [{ name: 'repo', changedAt: T0 + 30_000 }], ['Code quality', 'Nope']);
    expect(checks.map((check) => check.name)).toEqual(['Code quality', 'Code review']);
    const [quality, review] = checks;
    expect(quality).toMatchObject({ run: { kind: 'never' }, enabled: false, waitText: 'Code quality is already running', running: { sessionId: 'cq', state: 'running' }, icon: '✨' });
    expect(review).toMatchObject({ run: { kind: 'stale', sessionId: 'cr' }, enabled: false, waitText: 'waits until Code quality finishes: the checks run one at a time', running: null, icon: '🔍' });
    // Nothing can start while another check runs: they never run side by side.
    expect(checksToRun(checks)).toEqual([]);
    expect(checksToRun(checkStates(applying, [session('cr', 'Code review', 'idle', T0)], [])).map((check) => check.name)).toEqual(['Code quality']);
  });
});

describe('orderChecks and moveCheck', () => {
  it('drops unknown and repeated names and appends missing checks in stage order', () => {
    expect(orderChecks(undefined)).toEqual(['Code review', 'Code quality']);
    expect(orderChecks(['Code quality', 'Code quality', 'Lint'])).toEqual(['Code quality', 'Code review']);
    expect(orderChecks('nope')).toEqual(['Code review', 'Code quality']);
  });

  it('moves a check up or down and stays inside the list', () => {
    expect(moveCheck([], 'Code quality', -1)).toEqual(['Code quality', 'Code review']);
    expect(moveCheck([], 'Code review', -1)).toEqual(['Code review', 'Code quality']);
    expect(moveCheck(['Code quality'], 'Code quality', 1)).toEqual(['Code review', 'Code quality']);
    expect(moveCheck([], 'Missing', 1)).toEqual(['Code review', 'Code quality']);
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
