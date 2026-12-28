import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exec } from '../src/exec.js';
import {
  checkBaseUnchanged,
  checkWorktreeBase,
  runEvalCommand,
} from '../src/approach-worktrees.js';
import {
  executeApproachRun,
  prepareApproach,
  type ApproachParticipantOutcome,
  type ApproachParticipantRequest,
  type ApproachRunHost,
  type ApproachRunTimelineItem,
} from '../src/approach-runs.js';

const AVAILABLE = ['mock/mock-coder', 'mock/mock-alt'];
const temps: string[] = [];

afterEach(() => {
  while (temps.length) {
    const dir = temps.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
});

async function git(cwd: string, ...args: string[]) {
  return exec('git', args, { cwd, timeoutMs: 30_000 });
}

const WAIT_JS = `const fs = require('node:fs');
fs.writeFileSync('eval-started.txt', 'started');
setTimeout(() => process.exit(0), 1500);
`;

const CHECK_JS = `const fs = require('node:fs');
const spec = fs.existsSync('spec.json') ? JSON.parse(fs.readFileSync('spec.json', 'utf8')) : {};
const content = fs.existsSync('result.txt') ? fs.readFileSync('result.txt', 'utf8').trim() : '';
const want = String(spec.accept ?? '');
if (want && content.includes(want)) {
  console.log('checked ok: ' + content);
  process.exit(0);
}
console.log('expected ' + JSON.stringify(want) + ', got ' + JSON.stringify(content));
process.exit(1);
`;

interface Repo {
  root: string;
  repo: string;
  worktreesRoot: string;
  base: string;
}

async function makeRepo(spec: Record<string, unknown> = { accept: 'attempt-1' }): Promise<Repo> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-approach-wt-'));
  temps.push(root);
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  const init = await git(repo, 'init', '-q');
  expect(init.code).toBe(0);
  await git(repo, 'config', 'user.email', 'test@example.com');
  await git(repo, 'config', 'user.name', 'Test');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'base-a\n');
  fs.writeFileSync(path.join(repo, 'shared.txt'), 'base-shared\n');
  fs.writeFileSync(path.join(repo, 'check.js'), CHECK_JS);
  fs.writeFileSync(path.join(repo, 'wait.js'), WAIT_JS);
  fs.writeFileSync(path.join(repo, 'spec.json'), JSON.stringify(spec));
  expect((await git(repo, 'add', '-A')).code).toBe(0);
  expect((await git(repo, 'commit', '-qm', 'base')).code).toBe(0);
  const head = await git(repo, 'rev-parse', 'HEAD');
  return { root, repo, worktreesRoot: path.join(root, 'worktrees'), base: head.stdout.trim() };
}

function initial(pattern: ApproachRunTimelineItem['pattern'], runId = 'ap_wt'): ApproachRunTimelineItem {
  return {
    kind: 'approach-run', id: runId, at: '2026-12-19T12:00:00.000Z', runId, pattern, state: 'running', participants: [],
    startedAt: '2026-12-19T12:00:00.000Z',
  };
}

interface FakeOptions {
  spawn: (request: ApproachParticipantRequest, signal?: AbortSignal) => Promise<ApproachParticipantOutcome> | ApproachParticipantOutcome;
}

function fakeWorktreeHost(repo: Repo, options: FakeOptions) {
  const updates: ApproachRunTimelineItem[] = [];
  const requests: ApproachParticipantRequest[] = [];
  const discarded: string[] = [];
  let clock = Date.parse('2026-12-19T12:00:01.000Z');
  const host: ApproachRunHost = {
    models: () => AVAILABLE,
    now: () => new Date(clock++).toISOString(),
    update: (item) => void updates.push(item),
    workspace: () => ({ baseDir: repo.repo, worktreesRoot: repo.worktreesRoot }),
    discard: (childId) => void discarded.push(childId),
    spawn: async (request, signal) => {
      requests.push(request);
      return options.spawn(request, signal);
    },
  };
  return { host, updates, requests, discarded };
}

const ok = (request: ApproachParticipantRequest, text = 'done'): ApproachParticipantOutcome => ({
  ok: true, text, childId: `child-${request.id}`, costUsd: 0.01, tokensIn: 120, tokensOut: 40,
});

function writeWorktree(request: ApproachParticipantRequest, name: string, content: string): void {
  expect(request.cwd).toBeTruthy();
  fs.writeFileSync(path.join(request.cwd!, name), content);
}

async function branches(repo: string): Promise<string[]> {
  const result = await git(repo, 'branch', '--list', 'howl/run-*');
  return result.stdout.split('\n').map((line) => line.replace(/^[*+]?\s*/, '').trim()).filter(Boolean);
}

async function baseStatus(repo: string): Promise<string> {
  const result = await git(repo, 'status', '--porcelain=v1', '-uall');
  return result.stdout.trim();
}

describe('worktree base checks', () => {
  it('refuses a non-git folder, a dirty tree and an empty repo, and accepts a clean commit', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-not-git-'));
    temps.push(plain);
    expect(await checkWorktreeBase(plain)).toEqual({ ok: false, error: expect.stringContaining('needs a git repository') });
    const repo = await makeRepo();
    expect(await checkWorktreeBase(repo.repo)).toEqual({ ok: true, head: repo.base });
    fs.writeFileSync(path.join(repo.repo, 'dirty.txt'), 'dirty\n');
    expect(await checkWorktreeBase(repo.repo)).toEqual({ ok: false, error: expect.stringContaining('must be clean') });
    fs.rmSync(path.join(repo.repo, 'dirty.txt'));
    expect((await git(repo.repo, 'commit', '--allow-empty', '-qm', 'moved')).code).toBe(0);
    const moved = await checkBaseUnchanged(repo.repo, repo.base);
    expect(moved).toEqual({ ok: false, error: expect.stringContaining('base HEAD moved') });
    fs.writeFileSync(path.join(repo.repo, 'dirty.txt'), 'dirty\n');
    expect(await checkBaseUnchanged(repo.repo, repo.base)).toMatchObject({ ok: false, error: expect.stringContaining('base HEAD moved') });
  });

  it('reports a spawn/cwd failure in an eval as an error, not a failed test', async () => {
    const evaluated = await runEvalCommand('git --version', path.join(os.tmpdir(), 'definitely-missing-howl-dir'), 2_000);
    expect(evaluated.status).toBe('error');
    expect(evaluated.exitCode).toBeUndefined();
  });
});

describe('best-of-n on real worktrees', () => {
  it('isolates attempts, runs the eval, applies the unique winner uncommitted and removes every worktree and branch', async () => {
    const repo = await makeRepo({ accept: 'attempt-1' });
    const prepared = prepareApproach({
      pattern: 'best-of-n', task: 'Write the winning marker', eval: 'node check.js', attempts: 2, reason: 'Two approaches to compare',
      files: ['result.txt'], model: 'mock/mock-coder',
    }, AVAILABLE);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        const id = request.id;
        writeWorktree(request, 'result.txt', `${id}\n`);
        return ok(request, `wrote ${id}`);
      },
    });
    const outcome = await executeApproachRun(initial('best-of-n'), prepared.params, fake.host);
    expect(fake.requests.map((request) => request.id)).toEqual(['attempt-1', 'attempt-2']);
    expect(fake.requests.every((request) => request.preset === 'developer')).toBe(true);
    expect(fake.requests.every((request) => request.role === 'attempt')).toBe(true);
    const cwds = fake.requests.map((request) => request.cwd!);
    expect(new Set(cwds).size).toBe(2);
    expect(cwds.every((cwd) => cwd !== repo.repo && cwd.startsWith(repo.worktreesRoot))).toBe(true);
    expect(fake.requests[0]!.prompt).toContain('Write the winning marker');
    expect(fake.requests[0]!.prompt).toContain('attempt 1 of 2');
    expect(fake.requests[1]!.prompt).toContain('attempt 2 of 2');
    expect(fake.requests[0]!.prompt).toContain('isolated git worktree');
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('done');
    expect(last.baseCommit).toBe(repo.base);
    expect(last.participants).toHaveLength(2);
    expect(last.participants[0]).toMatchObject({ id: 'attempt-1', state: 'done', winner: true });
    expect(last.participants[1]).toMatchObject({ id: 'attempt-2', state: 'done' });
    expect(last.participants[0]!.eval).toMatchObject({ status: 'passed', exitCode: 0, command: 'node check.js' });
    expect(last.participants[0]!.eval?.output).toContain('checked ok: attempt-1');
    expect(last.participants[0]!.eval?.durationMs).toBeGreaterThanOrEqual(0);
    expect(last.participants[1]!.eval).toMatchObject({ status: 'failed', exitCode: 1 });
    expect(last.participants[1]!.eval?.output).toContain('expected "attempt-1"');
    expect(last.participants[0]!.diff).toMatchObject({ added: 1, removed: 0, files: [{ path: 'result.txt', added: 1, removed: 0 }] });
    expect(last.participants[1]!.diff).toMatchObject({ added: 1, removed: 0 });
    expect(last.result?.pattern).toBe('best-of-n');
    expect(last.result?.apply).toMatchObject({ status: 'applied', baseCommit: repo.base, files: ['result.txt'] });
    expect(outcome.text).toContain('Apply: applied');
    expect(outcome.text).toContain('WINNER');
    // Applied to the base working tree as uncommitted changes, no commit.
    expect(fs.readFileSync(path.join(repo.repo, 'result.txt'), 'utf8').trim()).toBe('attempt-1');
    expect((await git(repo.repo, 'rev-parse', 'HEAD')).stdout.trim()).toBe(repo.base);
    expect((await git(repo.repo, 'status', '--porcelain=v1')).stdout).toContain('?? result.txt');
    // Loser and winner worktrees/branches removed; child sessions discarded.
    expect(fs.existsSync(repo.worktreesRoot)).toBe(false);
    expect(cwds.every((cwd) => !fs.existsSync(cwd))).toBe(true);
    expect(await branches(repo.repo)).toEqual([]);
    expect(fake.discarded).toEqual(['child-attempt-1', 'child-attempt-2']);
    // Live card updates: both attempts running, then the winner and final applied result.
    expect(fake.updates.some((item) => item.state === 'running' && item.participants.some((person) => person.state === 'running'))).toBe(true);
    expect(fake.updates.at(-1)!.result?.apply?.status).toBe('applied');
  });

  it('guards a tie: applies nothing, discards nothing and keeps attempts, worktrees and branches for resolution', async () => {
    const repo = await makeRepo({ accept: 'attempt' });
    const prepared = prepareApproach({ pattern: 'best-of-n', task: 'x', eval: 'node check.js', attempts: 2 }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        writeWorktree(request, 'result.txt', `${request.id}\n`);
        return ok(request);
      },
    });
    const outcome = await executeApproachRun(initial('best-of-n'), prepared.params, fake.host);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('attention');
    expect(last.participants.every((person) => person.eval?.status === 'passed')).toBe(true);
    expect(last.participants.every((person) => !person.winner)).toBe(true);
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'tie', baseCommit: repo.base });
    expect(await baseStatus(repo.repo)).toBe('');
    expect(fake.discarded).toEqual([]);
    for (const person of last.participants) {
      expect(fs.existsSync(person.worktree!)).toBe(true);
      const wtHead = await git(person.worktree!, 'rev-parse', 'HEAD');
      expect(wtHead.stdout.trim()).toBe(repo.base);
      expect(fs.readFileSync(path.join(person.worktree!, 'result.txt'), 'utf8').trim()).toBe(person.id);
    }
    expect((await branches(repo.repo)).sort()).toEqual(last.participants.map((person) => person.branch!).sort());
    expect(outcome.text).toContain('NEEDS ATTENTION');
    expect(outcome.text).toContain('tie');
    expect(outcome.text).toContain(last.participants[0]!.worktree!);
    expect(outcome.text).toContain(last.participants[0]!.branch!);
  });

  it('guards no passing attempt and keeps the worktrees', async () => {
    const repo = await makeRepo({ accept: 'nobody' });
    const prepared = prepareApproach({ pattern: 'best-of-n', task: 'x', eval: 'node check.js' }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        writeWorktree(request, 'result.txt', `${request.id}\n`);
        return ok(request);
      },
    });
    const outcome = await executeApproachRun(initial('best-of-n'), prepared.params, fake.host);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('attention');
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'none-passed' });
    expect(last.participants.every((person) => person.eval?.status === 'failed')).toBe(true);
    expect(await baseStatus(repo.repo)).toBe('');
    expect(await branches(repo.repo)).toHaveLength(2);
    for (const person of last.participants) expect(fs.existsSync(person.worktree!)).toBe(true);
    expect(fake.discarded).toEqual([]);
    expect(outcome.text).toContain('No attempt passed its eval');
  });

  it('guards a failed participant and does not evaluate or apply the others', async () => {
    const repo = await makeRepo({ accept: 'attempt-1' });
    const prepared = prepareApproach({ pattern: 'best-of-n', task: 'x', eval: 'node check.js', attempts: 2 }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        if (request.id === 'attempt-1') {
          writeWorktree(request, 'result.txt', 'attempt-1\n');
          return ok(request);
        }
        return { ok: false, text: 'agent crashed', error: 'agent crashed', childId: `child-${request.id}` };
      },
    });
    const outcome = await executeApproachRun(initial('best-of-n'), prepared.params, fake.host);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('attention');
    expect(last.participants[0]!.eval?.status).toBe('passed');
    expect(last.participants[1]).toMatchObject({ id: 'attempt-2', state: 'failed' });
    expect(last.participants[1]!.eval).toBeUndefined();
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'participant-failed' });
    expect(await baseStatus(repo.repo)).toBe('');
    expect(fs.existsSync(last.participants[0]!.worktree!)).toBe(true);
    expect(await branches(repo.repo)).toHaveLength(2);
    expect(fake.discarded).toEqual([]);
    expect(outcome.text).toContain('did not finish cleanly');
  });

  it('guards an eval timeout as unreliable and keeps the attempts', async () => {
    const repo = await makeRepo({ accept: 'attempt-1' });
    const command = process.platform === 'win32' ? 'ping -n 3 127.0.0.1 >nul' : 'sleep 2';
    const prepared = prepareApproach({ pattern: 'best-of-n', task: 'x', eval: command, attempts: 2, eval_timeout: 0.2 }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        writeWorktree(request, 'result.txt', `${request.id}\n`);
        return ok(request);
      },
    });
    const outcome = await executeApproachRun(initial('best-of-n'), prepared.params, fake.host);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('attention');
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'eval-unreliable' });
    expect(last.participants.every((person) => person.eval?.status === 'timeout' && person.eval.timedOut === true)).toBe(true);
    expect(await baseStatus(repo.repo)).toBe('');
    expect(await branches(repo.repo)).toHaveLength(2);
    expect(outcome.text).toContain('eval did not finish reliably');
  }, 30_000);

  it('guards a base that became dirty during the run and keeps the attempts', async () => {
    const repo = await makeRepo({ accept: 'attempt-1' });
    const prepared = prepareApproach({ pattern: 'best-of-n', task: 'x', eval: 'node check.js', attempts: 2 }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        writeWorktree(request, 'result.txt', `${request.id}\n`);
        if (request.id === 'attempt-1') fs.writeFileSync(path.join(repo.repo, 'external-dirty.txt'), 'changed by someone else\n');
        return ok(request);
      },
    });
    const outcome = await executeApproachRun(initial('best-of-n'), prepared.params, fake.host);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('attention');
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'base-changed' });
    expect(fs.existsSync(path.join(repo.repo, 'result.txt'))).toBe(false);
    expect(fs.existsSync(path.join(repo.repo, 'external-dirty.txt'))).toBe(true);
    expect(await branches(repo.repo)).toHaveLength(2);
    expect(fake.discarded).toEqual([]);
    expect(outcome.text).toContain('base working tree gained uncommitted changes');
  });

  it('works when the session folder is itself a linked worktree', async () => {
    const repo = await makeRepo({ accept: 'attempt-1' });
    const sessionWt = path.join(repo.root, 'session-wt');
    expect((await git(repo.repo, 'worktree', 'add', '-q', '-b', 'session-branch', sessionWt, repo.base)).code).toBe(0);
    const prepared = prepareApproach({ pattern: 'best-of-n', task: 'x', eval: 'node check.js', attempts: 2 }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const updates: ApproachRunTimelineItem[] = [];
    const requests: ApproachParticipantRequest[] = [];
    const host: ApproachRunHost = {
      models: () => AVAILABLE,
      now: () => '2026-12-19T12:00:01.000Z',
      update: (item) => void updates.push(item),
      workspace: () => ({ baseDir: sessionWt, worktreesRoot: repo.worktreesRoot }),
      discard: () => undefined,
      spawn: async (request) => {
        requests.push(request);
        writeWorktree(request, 'result.txt', `${request.id}\n`);
        return ok(request);
      },
    };
    const outcome = await executeApproachRun(initial('best-of-n'), prepared.params, host);
    const last = updates.at(-1)!;
    expect(last.state).toBe('done');
    expect(last.result?.apply).toMatchObject({ status: 'applied', files: ['result.txt'] });
    expect(fs.readFileSync(path.join(sessionWt, 'result.txt'), 'utf8').trim()).toBe('attempt-1');
    expect((await git(sessionWt, 'status', '--porcelain=v1')).stdout).toContain('?? result.txt');
    expect(requests.every((request) => request.cwd !== sessionWt)).toBe(true);
    expect(await branches(repo.repo)).toEqual([]);
    expect((await git(sessionWt, 'branch', '--list', 'session-branch')).stdout).toContain('session-branch');
    expect(outcome.text).toContain('Apply: applied');
  });

  it('guards a base HEAD that moved while the run was working and keeps every attempt', async () => {
    const repo = await makeRepo({ accept: 'attempt-1' });
    const prepared = prepareApproach({ pattern: 'best-of-n', task: 'x', eval: 'node check.js', attempts: 2 }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeWorktreeHost(repo, {
      spawn: async (request) => {
        writeWorktree(request, 'result.txt', `${request.id}\n`);
        if (request.id === 'attempt-1') {
          expect((await git(repo.repo, 'commit', '--allow-empty', '-qm', 'moved by someone else')).code).toBe(0);
        }
        return ok(request);
      },
    });
    const outcome = await executeApproachRun(initial('best-of-n'), prepared.params, fake.host);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('attention');
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'base-changed' });
    expect(last.result?.apply?.reason).toContain('base HEAD moved');
    expect(fs.existsSync(path.join(repo.repo, 'result.txt'))).toBe(false);
    expect(await branches(repo.repo)).toHaveLength(2);
    expect(fake.discarded).toEqual([]);
    expect(outcome.text).toContain('base HEAD moved');
  });

  it('stops an in-flight eval, marks it stopped and keeps the attempts without applying', async () => {
    const repo = await makeRepo({ accept: 'attempt-1' });
    const prepared = prepareApproach({ pattern: 'best-of-n', task: 'x', eval: 'node wait.js', attempts: 2, eval_timeout: 5 }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const controller = new AbortController();
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        writeWorktree(request, 'result.txt', `${request.id}\n`);
        return ok(request);
      },
    });
    const running = executeApproachRun(initial('best-of-n'), prepared.params, fake.host, controller.signal);
    const deadline = Date.now() + 20_000;
    const evalsStarted = () => fake.requests.length === 2 && fake.requests.every((request) => fs.existsSync(path.join(request.cwd!, 'eval-started.txt')));
    while (Date.now() < deadline && !evalsStarted()) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(evalsStarted()).toBe(true);
    controller.abort();
    const outcome = await running;
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('stopped');
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'stopped' });
    expect(last.participants.every((person) => person.eval?.status === 'stopped')).toBe(true);
    expect(await baseStatus(repo.repo)).toBe('');
    expect(await branches(repo.repo)).toHaveLength(2);
    expect(fake.discarded).toEqual([]);
    expect(outcome.text).toContain('Stopped before the eval finished');
  }, 30_000);

  it('stops running attempts, keeps partial state and never auto-discards on stop', async () => {
    const repo = await makeRepo({ accept: 'attempt-1' });
    const prepared = prepareApproach({ pattern: 'best-of-n', task: 'x', eval: 'node check.js', attempts: 2 }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const controller = new AbortController();
    const fake = fakeWorktreeHost(repo, {
      spawn: (request, signal) => {
        if (request.id === 'attempt-1') {
          writeWorktree(request, 'result.txt', 'attempt-1\n');
          return ok(request);
        }
        controller.abort();
        return new Promise<ApproachParticipantOutcome>((resolve) => {
          const finish = () => resolve({ ok: false, text: '', stopped: true, childId: `child-${request.id}` });
          if (signal?.aborted) finish();
          else signal?.addEventListener('abort', finish, { once: true });
        });
      },
    });
    const outcome = await executeApproachRun(initial('best-of-n'), prepared.params, fake.host, controller.signal);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('stopped');
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'stopped', baseCommit: repo.base });
    expect(last.participants[0]!.state).toBe('done');
    expect(last.participants[1]!.state).toBe('stopped');
    expect(await baseStatus(repo.repo)).toBe('');
    expect(await branches(repo.repo)).toHaveLength(2);
    for (const person of last.participants) expect(fs.existsSync(person.worktree!)).toBe(true);
    expect(fake.discarded).toEqual([]);
    expect(outcome.text).toContain('was stopped before it finished');
    expect(outcome.text).toContain(last.participants[0]!.worktree!);
  });

  it('refuses a dirty base before creating a card in executeApproachRun if the early check was bypassed', async () => {
    const repo = await makeRepo({ accept: 'attempt-1' });
    fs.writeFileSync(path.join(repo.repo, 'dirty.txt'), 'dirty\n');
    const prepared = prepareApproach({ pattern: 'best-of-n', task: 'x', eval: 'node check.js' }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeWorktreeHost(repo, { spawn: (request) => ok(request) });
    const outcome = await executeApproachRun(initial('best-of-n'), prepared.params, fake.host);
    expect(fake.requests).toHaveLength(0);
    expect(fake.updates.at(-1)).toMatchObject({ state: 'failed', error: expect.stringContaining('must be clean') });
    expect(outcome.text).toContain('must be clean');
  });
});

describe('parallel-lanes on real worktrees', () => {
  const lanes = [
    { name: 'alpha', task: 'Create alpha.txt', area: 'alpha area', files: ['alpha.txt'] },
    { name: 'beta', task: 'Create beta.txt', area: 'beta area', files: ['beta.txt'] },
  ];

  it('runs each lane in its own worktree, applies all disjoint changes together uncommitted and cleans up', async () => {
    const repo = await makeRepo();
    const prepared = prepareApproach({ pattern: 'parallel-lanes', lanes, reason: 'Two independent files' }, AVAILABLE);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        if (request.label === 'alpha') writeWorktree(request, 'alpha.txt', 'alpha\n');
        else writeWorktree(request, 'beta.txt', 'beta\n');
        return ok(request, `finished ${request.label}`);
      },
    });
    const outcome = await executeApproachRun(initial('parallel-lanes'), prepared.params, fake.host);
    expect(fake.requests.map((request) => [request.id, request.role, request.label])).toEqual([
      ['lane-1', 'lane', 'alpha'], ['lane-2', 'lane', 'beta'],
    ]);
    expect(fake.requests.every((request) => request.preset === 'developer')).toBe(true);
    expect(fake.requests[0]!.prompt).toContain('lane "alpha"');
    expect(fake.requests[0]!.prompt).toContain('Create alpha.txt');
    expect(fake.requests[0]!.prompt).toContain('disjoint area');
    expect(fake.requests[0]!.prompt).toContain('alpha area');
    const cwds = fake.requests.map((request) => request.cwd!);
    expect(new Set(cwds).size).toBe(2);
    expect(cwds.every((cwd) => cwd !== repo.repo)).toBe(true);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('done');
    expect(last.baseCommit).toBe(repo.base);
    expect(last.participants.map((person) => [person.label, person.state, person.diff?.added])).toEqual([
      ['alpha', 'done', 1], ['beta', 'done', 1],
    ]);
    expect(last.result?.pattern).toBe('parallel-lanes');
    expect(last.result?.apply).toMatchObject({ status: 'applied', baseCommit: repo.base });
    expect(last.result?.apply?.files?.sort()).toEqual(['alpha.txt', 'beta.txt']);
    expect(outcome.text).toContain('Apply: applied');
    expect(fs.readFileSync(path.join(repo.repo, 'alpha.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('alpha\n');
    expect(fs.readFileSync(path.join(repo.repo, 'beta.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe('beta\n');
    expect((await git(repo.repo, 'rev-parse', 'HEAD')).stdout.trim()).toBe(repo.base);
    expect(fs.existsSync(repo.worktreesRoot)).toBe(false);
    expect(cwds.every((cwd) => !fs.existsSync(cwd))).toBe(true);
    expect(await branches(repo.repo)).toEqual([]);
    expect(fake.discarded).toEqual(['child-lane-1', 'child-lane-2']);
  });

  it('guards overlapping lanes: applies nothing and keeps the lane worktrees and branches', async () => {
    const repo = await makeRepo();
    const prepared = prepareApproach({ pattern: 'parallel-lanes', lanes }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        if (request.label === 'alpha') writeWorktree(request, 'shared.txt', 'alpha changed the shared line\n');
        else writeWorktree(request, 'shared.txt', 'beta changed the shared line\n');
        return ok(request);
      },
    });
    const outcome = await executeApproachRun(initial('parallel-lanes'), prepared.params, fake.host);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('attention');
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'conflict' });
    expect(last.result?.apply?.reason).toMatch(/lane "(alpha|beta)" conflicts with another lane/);
    expect(fs.readFileSync(path.join(repo.repo, 'shared.txt'), 'utf8')).toBe('base-shared\n');
    expect((await baseStatus(repo.repo))).toBe('');
    expect(await branches(repo.repo)).toHaveLength(2);
    for (const person of last.participants) {
      expect(fs.existsSync(person.worktree!)).toBe(true);
      expect(fs.readFileSync(path.join(person.worktree!, 'shared.txt'), 'utf8')).not.toBe('base-shared\n');
    }
    expect(fake.discarded).toEqual([]);
    expect(outcome.text).toContain('NEEDS ATTENTION');
    expect(outcome.text).toContain('conflicts with another lane');
  });

  it('guards a failed lane and keeps every lane worktree', async () => {
    const repo = await makeRepo();
    const prepared = prepareApproach({ pattern: 'parallel-lanes', lanes }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        if (request.label === 'alpha') {
          writeWorktree(request, 'alpha.txt', 'alpha\n');
          return ok(request);
        }
        return { ok: false, text: 'lane crashed', error: 'lane crashed', childId: 'child-lane-2' };
      },
    });
    const outcome = await executeApproachRun(initial('parallel-lanes'), prepared.params, fake.host);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('attention');
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'participant-failed' });
    expect(last.participants.map((person) => person.state)).toEqual(['done', 'failed']);
    expect(await baseStatus(repo.repo)).toBe('');
    expect(await branches(repo.repo)).toHaveLength(2);
    expect(fake.discarded).toEqual([]);
    expect(outcome.text).toContain('did not finish cleanly');
  });

  it('guards a base change during lanes and keeps every worktree', async () => {
    const repo = await makeRepo();
    const prepared = prepareApproach({ pattern: 'parallel-lanes', lanes }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const fake = fakeWorktreeHost(repo, {
      spawn: (request) => {
        if (request.label === 'alpha') {
          writeWorktree(request, 'alpha.txt', 'alpha\n');
          fs.writeFileSync(path.join(repo.repo, 'moved.txt'), 'moved\n');
        } else writeWorktree(request, 'beta.txt', 'beta\n');
        return ok(request);
      },
    });
    const outcome = await executeApproachRun(initial('parallel-lanes'), prepared.params, fake.host);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('attention');
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'base-changed' });
    expect(fs.existsSync(path.join(repo.repo, 'alpha.txt'))).toBe(false);
    expect(fs.existsSync(path.join(repo.repo, 'moved.txt'))).toBe(true);
    expect(await branches(repo.repo)).toHaveLength(2);
    expect(fake.discarded).toEqual([]);
    expect(outcome.text).toContain('gained uncommitted changes');
  });

  it('stops lanes cleanly, keeping partial state and worktrees', async () => {
    const repo = await makeRepo();
    const prepared = prepareApproach({ pattern: 'parallel-lanes', lanes }, AVAILABLE);
    if (!prepared.ok) throw new Error('expected valid');
    const controller = new AbortController();
    const fake = fakeWorktreeHost(repo, {
      spawn: (request, signal) => {
        if (request.label === 'alpha') {
          writeWorktree(request, 'alpha.txt', 'alpha\n');
          return ok(request);
        }
        controller.abort();
        return new Promise<ApproachParticipantOutcome>((resolve) => {
          const finish = () => resolve({ ok: false, text: '', stopped: true, childId: 'child-lane-2' });
          if (signal?.aborted) finish();
          else signal?.addEventListener('abort', finish, { once: true });
        });
      },
    });
    const outcome = await executeApproachRun(initial('parallel-lanes'), prepared.params, fake.host, controller.signal);
    const last = fake.updates.at(-1)!;
    expect(last.state).toBe('stopped');
    expect(last.result?.apply).toMatchObject({ status: 'guarded', code: 'stopped', baseCommit: repo.base });
    expect(last.participants.map((person) => person.state)).toEqual(['done', 'stopped']);
    expect(await baseStatus(repo.repo)).toBe('');
    expect(await branches(repo.repo)).toHaveLength(2);
    for (const person of last.participants) expect(fs.existsSync(person.worktree!)).toBe(true);
    expect(fake.discarded).toEqual([]);
    expect(outcome.text).toContain('Stopped before the lanes finished');
  });
});
