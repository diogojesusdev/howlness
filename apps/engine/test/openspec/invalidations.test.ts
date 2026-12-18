import { describe, expect, it } from 'vitest';
import type { ArtifactInfo, CheckState, CodeChange, ReportRepo, SessionSummary } from '@howlness/protocol';
import { attentionFacts, changeInvalidations, type InvalidationInput } from '../../src/features/openspec/invalidations.js';

const T = (hhmm: string) => Date.parse(`2026-12-17T${hhmm}:00Z`);
const at = (hhmm: string) => new Date(T(hhmm)).toISOString();
const DIR = 'openspec/changes/x';

const artifacts = (present: Record<string, string[]>): ArtifactInfo[] => ['proposal', 'design', 'specs', 'tasks', 'review', 'verify'].map((id) => ({
  id, generates: `${id}.md`, present: !!present[id]?.length, paths: (present[id] ?? []).map((file) => `${DIR}/${file}`),
}));
const ALL = { proposal: ['proposal.md'], design: ['design.md'], specs: ['specs/desk/spec.md'], tasks: ['tasks.md'], review: ['review.md'] };

const session = (stage: string, ended: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: `s-${stage}-${ended}`, scopeId: 'sc', title: stage, kind: 'regular', state: 'idle', createdAt: at('08:00'), updatedAt: at(ended),
  cwd: '.', costUsd: 0, tokens: 0, openspec: { change: 'x', stage }, lastTurnEndedAt: at(ended), ...over,
} as SessionSummary);

const place = (name: string, changed: string | null, over: Partial<CodeChange> = {}): CodeChange => ({ name, changedAt: changed ? at(changed) : null, what: 'commit abc1234', error: null, ...over });

const input = (over: Partial<InvalidationInput> & { times?: Record<string, string>; done?: number } = {}): InvalidationInput => {
  const times = Object.fromEntries(Object.entries(over.times ?? {}).map(([file, hhmm]) => [`${DIR}/${file}`, T(hhmm)]));
  return {
    detail: {
      step: 'Apply', archived: false, artifacts: artifacts(ALL), sessions: [],
      taskList: { path: `${DIR}/tasks.md`, items: [], done: over.done ?? 5, total: 5 }, tasks: { done: over.done ?? 5, total: 5 },
      ...over.detail,
    },
    fileTimes: times,
    code: over.code ?? [],
    checks: over.checks ?? [],
    repos: over.repos ?? null,
    ...(over.deploys ? { deploys: over.deploys } : {}),
    ...(over.manual ? { manual: over.manual } : {}),
    ...(over.linkedAt !== undefined ? { linkedAt: over.linkedAt } : {}),
  };
};

const only = (facts: ReturnType<typeof changeInvalidations>, artifact: string) => facts.filter((fact) => fact.artifact === artifact);

describe('change invalidations', () => {
  it('says the specs may need Update change when code changed after the plan, per repo', () => {
    const facts = changeInvalidations(input({
      times: { 'proposal.md': '09:00', 'specs/desk/spec.md': '09:30', 'tasks.md': '10:00', 'review.md': '09:45' },
      code: [place('acme/api', '11:00'), place('acme/web', '09:59')],
    }));
    const specs = only(facts, 'specs');
    expect(specs.map((fact) => [fact.repo, fact.state])).toEqual([['acme/api', 'stale'], ['acme/web', 'fresh']]);
    expect(specs[0]!.cause).toMatch(/may need Update change/);
    expect(specs[0]!.since).toBe(at('11:00'));
  });

  it('leaves the specs alone while tasks are open, in Propose, and once archived', () => {
    const code = [place('acme/api', '11:00')];
    const times = { 'tasks.md': '10:00' };
    expect(only(changeInvalidations(input({ times, code, done: 3 })), 'specs')).toEqual([]);
    expect(only(changeInvalidations(input({ times, code, detail: { ...input().detail, step: 'Propose' } })), 'specs')).toEqual([]);
    expect(changeInvalidations(input({ times, code, detail: { ...input().detail, archived: true } }))).toEqual([]);
  });

  it('counts a finished Apply, Update change, Code quality or verify.md as bringing plan and code back in line', () => {
    const code = [place('acme/api', '11:00')];
    const times = { 'tasks.md': '10:00' };
    const update = changeInvalidations(input({ times, code, detail: { ...input().detail, sessions: [session('Update change', '11:01')] } }));
    expect(only(update, 'specs')[0]!.state).toBe('fresh');
    const quality = changeInvalidations(input({ times, code, detail: { ...input().detail, sessions: [session('Code quality', '11:00')] } }));
    expect(only(quality, 'specs')[0]!.state).toBe('fresh');
    // Apply's own turn end counts as its last edits landing where the tasks say; code newer than it still drifts.
    const apply = changeInvalidations(input({ times, code, detail: { ...input().detail, sessions: [session('Apply', '11:05')] } }));
    expect(only(apply, 'specs')[0]!.state).toBe('fresh');
    const later = changeInvalidations(input({ code: [place('acme/api', '11:10')], times, detail: { ...input().detail, sessions: [session('Apply', '11:05')] } }));
    expect(only(later, 'specs')[0]!.state).toBe('stale');
  });

  it('cannot tell while Update change runs, or when the code time is unknown', () => {
    const running = changeInvalidations(input({ times: { 'tasks.md': '10:00' }, code: [place('acme/api', '11:00')], detail: { ...input().detail, sessions: [session('Update change', '10:30', { state: 'running' })] } }));
    expect(only(running, 'specs')[0]).toMatchObject({ state: 'unknown', cause: 'Update change is running: compare once it finishes.' });
    const broken = changeInvalidations(input({ times: { 'tasks.md': '10:00' }, code: [place('folder', null, { error: 'not a git repo: checks cannot go out of date here' })] }));
    expect(only(broken, 'specs')[0]!.state).toBe('unknown');
  });

  it('marks review.md stale when what it reviewed changed after it, ignoring tasks.md', () => {
    const stale = changeInvalidations(input({ times: { 'review.md': '09:00', 'specs/desk/spec.md': '09:30', 'tasks.md': '12:00' } }));
    expect(only(stale, 'review')[0]).toMatchObject({ state: 'stale', since: at('09:30') });
    expect(only(stale, 'review')[0]!.cause).toMatch(/^specs changed/);
    const fresh = changeInvalidations(input({ times: { 'review.md': '10:00', 'specs/desk/spec.md': '09:30', 'tasks.md': '12:00' } }));
    expect(only(fresh, 'review')[0]!.state).toBe('fresh');
    // A Review session that finished after its own spec edits covers them.
    const covered = changeInvalidations(input({ times: { 'review.md': '09:00', 'specs/desk/spec.md': '09:30' }, detail: { ...input().detail, sessions: [session('Review', '09:31')] } }));
    expect(only(covered, 'review')[0]!.state).toBe('fresh');
    // No review.md: nothing to say.
    expect(only(changeInvalidations(input({ times: { 'specs/desk/spec.md': '09:30' }, detail: { ...input().detail, artifacts: artifacts({ specs: ['specs/desk/spec.md'] }) } })), 'review')).toEqual([]);
  });

  it('marks verify.md stale against newer code, finding a verify.md the schema does not declare', () => {
    const detail = { ...input().detail, artifacts: artifacts({ tasks: ['tasks.md'] }), documents: [{ path: `${DIR}/verify.md`, name: 'verify.md', text: '', etag: '', editable: true }] };
    const facts = changeInvalidations(input({ detail, times: { 'tasks.md': '09:00', 'verify.md': '10:00' }, code: [place('acme/api', '10:30'), place('acme/web', '09:00')] }));
    expect(only(facts, 'verify').map((fact) => [fact.repo, fact.state])).toEqual([['acme/api', 'stale'], ['acme/web', 'fresh']]);
  });

  it('turns the code checks, local work and CI into facts', () => {
    const checks: CheckState[] = [
      { name: 'Code Review', icon: null, enabled: true, waitText: null, running: null, run: { kind: 'stale', at: at('09:00'), sessionId: 's', changedAt: at('10:00'), sources: ['acme/api'] } },
      { name: 'SonarQube', icon: null, enabled: true, waitText: null, running: null, run: { kind: 'never' } },
    ];
    const repo = (name: string, over: Partial<ReportRepo>): ReportRepo => ({
      name, self: false, host: 'github.com', repo: `acme/${name}`, branch: 'change/x', current: 'change/x', pr: null, failingChecks: [], pendingChecks: 0, comments: null, local: null, flags: [], ...over,
    });
    const pr = (number: number) => ({ number, title: 't', url: `https://github.com/acme/x/pull/${number}`, state: 'OPEN', draft: false, review: null });
    const facts = changeInvalidations(input({
      checks,
      repos: [
        repo('api', { pr: pr(21), failingChecks: ['unit', 'lint'], local: { changed: 2, unpushed: 1, behind: 0 } }),
        repo('web', { pr: pr(7), pendingChecks: 3, local: { changed: 0, unpushed: 0, behind: 0 } }),
        repo('docs', { pr: { ...pr(9), state: 'MERGED' } }),
      ],
    }));
    expect(only(facts, 'code-check')).toEqual([{ artifact: 'code-check', name: 'Code Review', state: 'stale', cause: 'The code changed (acme/api) after Code Review last ran.', since: at('10:00') }]);
    expect(only(facts, 'push').map((fact) => [fact.repo, fact.state, fact.cause])).toEqual([
      ['acme/api', 'stale', 'acme/api: 2 uncommitted files, 1 commit not pushed.'],
      ['acme/web', 'fresh', 'acme/web: everything is committed and pushed.'],
    ]);
    expect(only(facts, 'ci').map((fact) => [fact.repo, fact.state])).toEqual([['acme/api', 'stale'], ['acme/web', 'unknown']]);
    expect(attentionFacts(facts).map((fact) => fact.state)).toEqual(['stale', 'stale', 'stale', 'unknown']);
  });

  it('falls back to uncommitted files from git when the repos were not read', () => {
    const facts = changeInvalidations(input({ code: [place('acme/api', '09:00', { dirty: 3 })], done: 1 }));
    expect(only(facts, 'push')).toEqual([{ artifact: 'push', state: 'stale', cause: 'acme/api: 3 uncommitted files.', since: at('09:00'), repo: 'acme/api' }]);
  });

  it('says a deploying repo needs its K8s services re-linked once its pushed work passed CI, per repo', () => {
    const repo = (name: string, over: Partial<ReportRepo> = {}): ReportRepo => ({
      name, self: false, host: 'github.com', repo: `acme/${name}`, branch: 'change/x', current: 'change/x', pr: null, failingChecks: [], pendingChecks: 0, comments: null, local: null, flags: [], ...over,
    });
    const pr = (number: number, state = 'OPEN') => ({ number, title: 't', url: `https://github.com/acme/x/pull/${number}`, state, draft: false, review: null });
    const pushed = (hhmm: string) => ({ changed: 0, unpushed: 0, behind: 0, lastCommitAt: at(hhmm) });
    const base = { done: 5, deploys: ['acme/api', 'acme/web', 'acme/portal'], linkedAt: T('10:00') };
    const facts = changeInvalidations(input({
      ...base,
      repos: [
        repo('api', { pr: pr(21), local: pushed('11:00') }),
        repo('web', { pr: pr(7), pendingChecks: 2, local: pushed('11:00') }),
        repo('portal', { pr: pr(9), failingChecks: ['unit'], local: pushed('11:00') }),
        repo('old', { local: pushed('09:00') }),
      ],
    }));
    expect(only(facts, 'deploy').map((fact) => [fact.repo, fact.state])).toEqual([['acme/api', 'stale'], ['acme/web', 'unknown'], ['acme/portal', 'unknown']]);
    expect(only(facts, 'deploy')[0]).toMatchObject({ since: at('11:00') });
    expect(only(facts, 'deploy')[0]!.cause).toMatch(/may need re-linking/);
    expect(only(facts, 'deploy')[1]!.cause).toMatch(/CI is still running on #7/);
    expect(only(facts, 'deploy')[2]!.cause).toMatch(/CI fails on #9/);
    // Work pushed before the last link is fresh; nothing unpushed or without pushed commits is compared.
    const fresh = changeInvalidations(input({ ...base, repos: [repo('api', { local: pushed('09:00') })] }));
    expect(only(fresh, 'deploy')[0]!.state).toBe('fresh');
    const unpushed = changeInvalidations(input({ ...base, repos: [repo('api', { local: { changed: 1, unpushed: 1, behind: 0, lastCommitAt: at('11:00') } })] }));
    expect(only(unpushed, 'deploy')).toEqual([]);
    // Without a set link time, or without the report, there is nothing to compare.
    expect(only(changeInvalidations(input({ ...base, linkedAt: null, repos: [repo('api', { local: pushed('11:00') })] })), 'deploy')).toEqual([]);
    expect(only(changeInvalidations(input({ ...base, repos: null })), 'deploy')).toEqual([]);
  });

  it('warns a non-deploying repo for a manual deploy, trusts a mark until a newer push, and keeps CI gating it', () => {
    const repo = (name: string, over: Partial<ReportRepo> = {}): ReportRepo => ({
      name, self: false, host: 'github.com', repo: `acme/${name}`, branch: 'change/x', current: 'change/x', pr: null, failingChecks: [], pendingChecks: 0, comments: null, local: null, flags: [], ...over,
    });
    const pr = (number: number, state = 'OPEN') => ({ number, title: 't', url: `https://github.com/acme/x/pull/${number}`, state, draft: false, review: null });
    const pushed = (hhmm: string) => ({ changed: 0, unpushed: 0, behind: 0, lastCommitAt: at(hhmm) });
    const base = { done: 5, manual: { 'acme/api': null as number | null, 'acme/web': null as number | null }, linkedAt: T('10:00') };
    // Not flagged, pushed after the links and not marked: a manual deploy is needed, with the cause naming it.
    const stale = only(changeInvalidations(input({ ...base, repos: [repo('api', { pr: pr(21), local: pushed('11:00') })] })), 'deploy');
    expect(stale).toHaveLength(1);
    expect(stale[0]).toMatchObject({ repo: 'acme/api', state: 'stale', manual: true, since: at('11:00') });
    expect(stale[0]!.cause).toMatch(/does not deploy on push/);
    expect(stale[0]!.cause).toMatch(/deploy it yourself, then mark it deployed/);
    // Marked for this push: fresh, and the mark's time is the since.
    const marked = only(changeInvalidations(input({ ...base, manual: { 'acme/api': T('11:05') }, repos: [repo('api', { local: pushed('11:00') })] })), 'deploy');
    expect(marked[0]).toMatchObject({ state: 'fresh', manual: true, since: at('11:05') });
    expect(marked[0]!.cause).toMatch(/Manually deployed after the last push/);
    // A newer push (11:30) is past the mark (11:05): stale again.
    const newer = only(changeInvalidations(input({ ...base, manual: { 'acme/api': T('11:05') }, repos: [repo('api', { local: pushed('11:30') })] })), 'deploy');
    expect(newer[0]).toMatchObject({ state: 'stale', manual: true, since: at('11:30') });
    // CI pending or failing holds the manual warning back, same as the deploying-on-push path.
    expect(only(changeInvalidations(input({ ...base, repos: [repo('api', { pr: pr(7), pendingChecks: 2, local: pushed('11:00') })] })), 'deploy')[0]).toMatchObject({ state: 'unknown', manual: true });
    expect(only(changeInvalidations(input({ ...base, repos: [repo('api', { pr: pr(9), failingChecks: ['unit'], local: pushed('11:00') })] })), 'deploy')[0]).toMatchObject({ state: 'unknown', manual: true });
    // Flagged repos stay on the re-link path and are never marked manual.
    const flagged = only(changeInvalidations(input({ done: 5, deploys: ['acme/api'], manual: {}, linkedAt: T('10:00'), repos: [repo('api', { local: pushed('11:00') })] })), 'deploy');
    expect(flagged[0]).toMatchObject({ state: 'stale' });
    expect(flagged[0]!.manual).toBeUndefined();
  });
});
