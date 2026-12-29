import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { ChangeDetail, CheckState, CodeChange, ReportRepo, SessionSummary, StageAction } from '@howlness/protocol';
import { changeDigest, DIGEST_MAX } from '../../src/features/openspec/digest.js';
import { changeInvalidations } from '../../src/features/openspec/invalidations.js';
import { nextStepCandidates } from '../../src/features/openspec/next-candidates.js';
import { readFileTimes, turnEvent } from '../../src/features/openspec/next-steps-gather.js';

const T = (hhmm: string) => Date.parse(`2026-12-17T${hhmm}:00Z`);
const at = (hhmm: string) => new Date(T(hhmm)).toISOString();
const DIR = 'openspec/changes/desk-booking-owner';

const session = (id: string, stage: string | null, ended: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'store', title: stage ?? 'Show who booked each desk', kind: stage ? 'regular' : 'workspace-master', state: 'idle', createdAt: at('08:00'), updatedAt: at(ended),
  cwd: '.', costUsd: 0, tokens: 0, openspec: { change: 'desk-booking-owner', stage }, lastTurnEndedAt: at(ended), ...over,
} as SessionSummary);

const action = (name: string, step: 'Propose' | 'Apply' | 'Archive', over: Partial<StageAction> = {}): StageAction => ({
  name, step, kind: 'run', icon: null, enabled: true, waitText: null, running: null, lastRun: null, followUp: null, ...over,
});

/** A realistic change: reviewed, applied, then the user asked the Apply session for a change the specs do not have. */
function scenario() {
  const sessions = [
    session('cm-1', null, '12:10', { state: 'running' }),
    session('apply-1', 'Apply', '11:40'),
    session('review-1', 'Review', '09:50'),
    session('propose-1', 'Propose', '09:20'),
  ];
  const artifacts = [
    { id: 'proposal', generates: 'proposal.md', present: true, paths: [`${DIR}/proposal.md`] },
    { id: 'design', generates: 'design.md', present: true, paths: [`${DIR}/design.md`] },
    { id: 'specs', generates: 'specs/**/*.md', present: true, paths: [`${DIR}/specs/desk-booking/spec.md`] },
    { id: 'tasks', generates: 'tasks.md', present: true, paths: [`${DIR}/tasks.md`] },
    { id: 'review', generates: 'review.md', present: true, paths: [`${DIR}/review.md`] },
  ];
  const detail = {
    name: 'desk-booking-owner', title: 'Show who booked each desk', path: DIR, step: 'Apply', label: 'Applying', archived: false, archivedOn: null,
    tasks: { done: 8, total: 8 }, taskList: { path: `${DIR}/tasks.md`, items: [], done: 8, total: 8 }, artifacts, documents: [], deltas: [],
    review: { verdict: 'APPROVE', changesApplied: 'n/a', passed: true }, reviewGate: null, reviewOverride: false,
    actions: [
      action('Propose', 'Propose'), action('Review', 'Propose'), action('Open PR', 'Propose', { kind: 'extra' }),
      action('Apply', 'Apply', { lastRun: { sessionId: 'apply-1', at: at('11:40') } }), action('Update change', 'Apply'),
      action('Code review', 'Apply'), action('Code quality', 'Apply'),
      action('Sync', 'Archive', { enabled: false, waitText: 'every code repo\'s pull request must be merged' }), action('Archive', 'Archive', { enabled: false, waitText: 'Sync first' }),
    ],
    next: { name: 'Code Review', text: 'Run Code Review', enabled: true, waitText: null, checks: ['Code Review'] },
    sessions, activity: [],
  } as unknown as ChangeDetail;
  const fileTimes = {
    [`${DIR}/proposal.md`]: T('09:05'), [`${DIR}/design.md`]: T('09:10'), [`${DIR}/specs/desk-booking/spec.md`]: T('09:15'),
    [`${DIR}/review.md`]: T('09:48'), [`${DIR}/tasks.md`]: T('11:30'),
  };
  // The follow-up turn (12:00–12:10) changed the web app after the last tick of tasks.md.
  const code: CodeChange[] = [
    { name: 'acme/desk-web', changedAt: at('12:06'), what: 'src/app/desk-card.component.ts', error: null, dirty: 2 },
    { name: 'acme/desk-api', changedAt: at('11:25'), what: 'commit 9f3c2e1', error: null, dirty: 0 },
  ];
  const checks: CheckState[] = [
    { name: 'Code Review', icon: '🔍✨', enabled: true, waitText: null, running: null, stages: ['Code quality', 'Code review'], stagesDone: 2,
      run: { kind: 'stale', at: at('11:55'), sessionId: 'cr-1', changedAt: at('12:06'), sources: ['acme/desk-web'] } },
  ];
  const repo = (name: string, over: Partial<ReportRepo>): ReportRepo => ({
    name, self: false, host: 'github.com', repo: `acme/${name}`, branch: 'change/desk-booking-owner', current: 'change/desk-booking-owner', pr: null, failingChecks: [], pendingChecks: 0, comments: null, local: null, flags: [], ...over,
  });
  const repos = [
    repo('desk-web', { local: { changed: 2, unpushed: 0, behind: 0 } }),
    repo('desk-api', { pr: { number: 41, title: 'Owner on bookings', url: 'https://github.com/acme/desk-api/pull/41', state: 'OPEN', draft: false, review: null }, failingChecks: ['integration'], local: { changed: 0, unpushed: 0, behind: 0 } }),
  ];
  return { detail, fileTimes, code, checks, repos };
}

describe('openspec_status with what may be out of date and the suggested next steps', () => {
  it('reads a realistic change into a digest that leads with the failing CI, then Update change', () => {
    const { detail, fileTimes, code, checks, repos } = scenario();
    const invalidations = changeInvalidations({ detail, fileTimes, code, checks, repos });
    const candidates = nextStepCandidates({ stage: null, role: 'change master', detail, checks, invalidations, lastEvent: { kind: 'code_edited', stage: 'Apply', repos: ['acme/desk-web'] } });
    const digest = changeDigest({ detail, checks, code, invalidations, reposRead: true, candidates, self: 'cm-1', now: new Date(at('12:12')) });
    // Printed so the shape can be read in the test output.
    console.log(digest);
    expect(digest.length).toBeLessThanOrEqual(DIGEST_MAX);
    expect(digest).toContain('What may be out of date (from file, commit and run times; specs, review, verify, code checks, push and CI compared):');
    expect(digest).toContain('- ✗ specs + tasks (acme/desk-web): The code in acme/desk-web changed (src/app/desk-card.component.ts, 2026-12-17 12:06) after the delta specs and tasks.md were last updated (2026-12-17 11:40): they may need Update change.');
    expect(digest).toContain('- ✗ CI: CI fails on #41 in acme/desk-api: integration.');
    expect(digest).not.toContain('(acme/desk-api): The code');
    const suggested = digest.slice(digest.indexOf('Suggested next'));
    expect(suggested.split('\n').slice(1, 4)).toEqual([
      // Failing checks hold a pull request, so they come before the change's own steps.
      expect.stringMatching(/^- Fix CI in acme\/desk-api \(`send_prompt`\): CI fails on #41/),
      expect.stringMatching(/^- Update change \(`openspec_update_change`\): The code in acme\/desk-web changed/),
      expect.stringMatching(/^- Run Code Review \(`openspec_stage` Code Review\): /),
    ]);
  });

  it('says plainly when nothing is out of date', () => {
    const { detail, checks } = scenario();
    const fresh: CheckState[] = [{ ...checks[0]!, run: { kind: 'fresh', at: at('12:00'), sessionId: 'cr-1' } }];
    const invalidations = changeInvalidations({ detail, fileTimes: { [`${DIR}/tasks.md`]: T('12:00'), [`${DIR}/review.md`]: T('09:48') }, code: [], checks: fresh, repos: null });
    const digest = changeDigest({ detail, checks: fresh, code: [], invalidations, reposRead: false, candidates: nextStepCandidates({ stage: null, role: 'change master', detail, checks: fresh, invalidations }) });
    expect(digest).toContain('What may be out of date: nothing found (specs, review, verify, code checks and uncommitted work (pull requests and CI were not read) compared).');
    expect(digest).toContain('- Open PR (`openspec_open_pr`): Every task is ticked and nothing is out of date.');
  });
});

describe('next-step facts read from disk and from the turn', () => {
  const dirs: string[] = [];
  afterAll(() => { for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true }); });

  it('uses the commit time of an unchanged file and the mtime of an edited or new one', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-times-'));
    dirs.push(root);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env: { ...process.env, GIT_AUTHOR_DATE: '2026-01-02T03:04:05Z', GIT_COMMITTER_DATE: '2026-01-02T03:04:05Z' } });
    git('init', '-q');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    fs.mkdirSync(path.join(root, 'openspec/changes/x/specs/a'), { recursive: true });
    for (const file of ['proposal.md', 'tasks.md', 'specs/a/spec.md']) fs.writeFileSync(path.join(root, 'openspec/changes/x', file), file);
    git('add', '.');
    git('commit', '-q', '-m', 'plan');
    fs.writeFileSync(path.join(root, 'openspec/changes/x/tasks.md'), '- [x] done');
    fs.writeFileSync(path.join(root, 'openspec/changes/x/review.md'), 'VERDICT: APPROVE');
    const files = ['proposal.md', 'tasks.md', 'specs/a/spec.md', 'review.md'].map((file) => `openspec/changes/x/${file}`);
    const commit = Date.parse('2026-01-02T03:04:05Z');
    // Read again until it holds: on a loaded machine git can run past its time limit, and the file's mtime stands in.
    return vi.waitFor(async () => {
      const times = await readFileTimes(root, files);
      expect(times['openspec/changes/x/proposal.md']).toBe(commit);
      expect(times['openspec/changes/x/specs/a/spec.md']).toBe(commit);
      expect(times['openspec/changes/x/tasks.md']).toBeGreaterThan(commit + 1000);
      expect(times['openspec/changes/x/review.md']).toBeGreaterThan(commit + 1000);
    }, { timeout: 40_000, interval: 500 });
  });

  it('tells a turn that edited code from a stage that finished', () => {
    const code: CodeChange[] = [{ name: 'acme/web', changedAt: at('12:06'), what: null, error: null }];
    expect(turnEvent({ self: null, stage: 'Apply', turnStartedAt: T('12:00'), code, sessions: [] })).toEqual({ kind: 'code_edited', stage: 'Apply', repos: ['acme/web'] });
    expect(turnEvent({ self: null, stage: 'Code review', turnStartedAt: T('12:10'), code, sessions: [] })).toEqual({ kind: 'stage_finished', stage: 'Code review' });
    const self = session('cm-1', null, '11:00');
    const sessions = [session('apply-1', 'Apply', '11:40'), session('review-1', 'Review', '10:00'), session('cq-1', 'Code quality', '11:50', { state: 'running' })];
    expect(turnEvent({ self, stage: null, turnStartedAt: T('12:10'), code, sessions })).toEqual({ kind: 'stage_finished', stage: 'Apply' });
    expect(turnEvent({ self: session('cm-1', null, '11:45'), stage: null, turnStartedAt: T('12:10'), code, sessions })).toBeNull();
  });
});
