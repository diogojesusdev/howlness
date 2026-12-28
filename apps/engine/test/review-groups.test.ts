import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JiraRefInfo, ReviewCriteria, Scope, SessionState } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';
import { ReviewStore, reviewerPrompt, type ReviewGithub, type ReviewSessionPort } from '../src/reviews.js';
import { ReviewGroups, groupVerdict, readSynthesis, GROUP_CONCURRENCY } from '../src/review-groups.js';
import { ReviewCosts, costTagOf, sumCosts, type CostSession } from '../src/review-cost.js';
import { criteriaNotice, readCriteria, reviewJiraKeys, type ReviewCriteriaSource } from '../src/review-criteria.js';
import { paths } from '../src/paths.js';

const SHA = 'a'.repeat(40);
const NEW_SHA = 'b'.repeat(40);
const KEY = 'PROJ-128282';
const CRITERIA = '- Prices round to two decimals\n- A price can be reset';

let root = '';
let cwd = '';
const open: Array<{ close(): void }> = [];

beforeEach(() => {
  root = tempDir('review-groups-');
  cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
});

afterEach(() => {
  for (const item of open.splice(0)) item.close();
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

const wait = async (probe: () => boolean, ms = 3000) => {
  const deadline = Date.now() + ms;
  while (!probe()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const write = (dir: string, name: string, data: unknown) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data));
};

interface Started { id: string; prompt: string; reviewId?: string; groupId?: string }

/** Review store, groups and fake GitHub, Jira and sessions: a session stays running until the test ends it. */
function setup(options: { jira?: 'ok' | 'down' | 'none' } = {}) {
  const scope = { id: 'sc_1', kind: 'folder', label: 'repo', path: cwd } as unknown as Scope;
  const states = new Map<string, SessionState>();
  const started: Started[] = [];
  const heads = new Map<number, string>();
  const closed = new Set<number>();
  const jira = { mode: options.jira ?? 'ok', reads: [] as Array<{ key: string; refresh?: boolean }> };
  const port: ReviewSessionPort = {
    async start(input) {
      const id = `s${started.length + 1}`;
      started.push({ id, prompt: input.prompt, reviewId: input.reviewId, groupId: input.groupId });
      states.set(id, 'running');
      return id;
    },
    async resume(id) { states.set(id, 'running'); },
    state: (id) => states.get(id) ?? null,
    async stop(id) { states.set(id, 'idle'); },
  };
  const github = {
    listPullRequests: async () => [],
    prView: async ({ number }: { number: number }) => ({
      number, title: `Widgets ${number}`, url: `https://h.example/acme/widgets/pull/${number}`, isDraft: false,
      state: closed.has(number) ? 'CLOSED' : 'OPEN', headRefName: `feature/${KEY}-widgets-${number}`, headRefOid: heads.get(number) ?? SHA,
    }),
  } as unknown as ReviewGithub;
  const source: ReviewCriteriaSource = async (key, request) => {
    jira.reads.push({ key, refresh: request?.refresh });
    if (jira.mode === 'down') throw new Error('Jira is not configured: set JIRA_URL and JIRA_PERSONAL_TOKEN.');
    return { key, title: 'Price widgets', url: `https://jira.example/browse/${key}`, acceptanceCriteria: jira.mode === 'none' ? null : CRITERIA, description: 'Widgets show prices.' } satisfies JiraRefInfo;
  };
  const store = new ReviewStore({
    get: () => scope, add: () => scope, ensureCwd: async () => cwd, folderForRepo: async () => null,
  } as never, port, { github, pollMs: 5, orderWaitMs: 50, criteria: source });
  const groups = new ReviewGroups({ reviews: store, sessions: port, criteria: source, pollMs: 5 });
  open.push(store, groups);
  const add = async (number: number) => store.add({ url: `https://h.example/acme/widgets/pull/${number}` });
  /** Ends the reviewer session of a review's newest run with a findings file. */
  const finish = (reviewId: string, verdict = 'APPROVE') => {
    const review = store.get(reviewId);
    const run = review.runs[0]!;
    const sessionId = run.slots![0]!.sessionId!;
    write(path.join(paths.reviews(), reviewId, run.id, 'review'), 'findings.json', { version: 1, verdict, summary: 'ok', findings: [] });
    states.set(sessionId, 'idle');
    return run;
  };
  return { store, groups, port, started, states, heads, closed, jira, add, finish };
}

const sessionOf = (t: ReturnType<typeof setup>, reviewId: string) => t.started.find((item) => item.reviewId === reviewId);

describe('acceptance criteria of a Jira item', () => {
  it('names the problem and does not invent criteria when Jira cannot be read', async () => {
    const criteria = await readCriteria([KEY], async () => { throw new Error('Jira answered 401.'); });
    expect(criteria.status).toBe('missing');
    expect(criteria.issues).toEqual([]);
    expect(criteriaNotice(criteria)).toContain('Jira answered 401.');
    const none = await readCriteria([KEY], async (key) => ({ key, title: 't', url: 'u', acceptanceCriteria: null }));
    expect(none.status).toBe('missing');
    expect(none.problems[0]?.reason).toContain('no acceptance criteria');
  });

  it('finds the keys of a pull request in its title, branch and recorded keys', () => {
    expect(reviewJiraKeys({ title: 'proj-1 fix', headRef: 'feature/OTHER-22-x', jiraKeys: ['PROJ-1', 'ABC-3'] })).toEqual(['PROJ-1', 'OTHER-22', 'ABC-3']);
  });

  it('refuses a single review of a pull request with a Jira key when its criteria cannot be read, unless the user goes on', async () => {
    const t = setup({ jira: 'down' });
    const review = await t.add(5);
    await expect(t.store.start(review.id, 'single')).rejects.toMatchObject({ status: 424, code: 'criteria-missing' });
    expect(t.started).toHaveLength(0);
    expect(t.store.get(review.id).runs).toHaveLength(0);
    const run = await t.store.start(review.id, 'single', undefined, undefined, { withoutCriteria: true });
    expect(run.criteria?.status).toBe('skipped');
    await wait(() => t.started.length === 1);
    expect(t.started[0]!.prompt).toContain('could not be read');
    expect(t.started[0]!.prompt).toContain('Do not make up criteria');
  });

  it('gives the criteria to the reviewer of a single pull request that has a Jira key', async () => {
    const t = setup();
    const review = await t.add(5);
    const run = await t.store.start(review.id, 'single');
    expect(run.criteria?.status).toBe('read');
    await wait(() => t.started.length === 1);
    expect(t.started[0]!.prompt).toContain('Prices round to two decimals');
    expect(t.started[0]!.prompt).toContain(`Jira ${KEY}`);
  });

  it('adds nothing to the prompt of a pull request that has no criteria', async () => {
    const t = setup();
    const review = await t.add(5);
    expect(reviewerPrompt(review, { headSha: SHA }, '/out', 'review')).not.toContain('acceptance criteria');
  });
});

describe('Review all with AI', () => {
  it('waits for the user when the criteria cannot be read, starts nothing, then goes on without them when asked', async () => {
    const t = setup({ jira: 'down' });
    const review = await t.add(5);
    const group = await t.groups.start(KEY);
    expect(group.state).toBe('criteria-missing');
    expect(group.criteria.problems[0]?.reason).toContain('JIRA_URL');
    expect(t.started).toHaveLength(0);
    const retry = await t.groups.start(KEY, { refreshCriteria: true });
    expect(t.jira.reads.at(-1)).toEqual({ key: KEY, refresh: true });
    expect(t.groups.list().filter((item) => item.state === 'criteria-missing')).toHaveLength(1);
    expect(retry.state).toBe('criteria-missing');
    const going = await t.groups.start(KEY, { withoutCriteria: true });
    expect(going.state).toBe('reviewing');
    expect(going.criteria.status).toBe('skipped');
    expect(t.groups.list().filter((item) => item.state === 'criteria-missing')).toHaveLength(0);
    await wait(() => t.started.length === 1);
    expect(t.started[0]!.reviewId).toBe(review.id);
    expect(t.started[0]!.prompt).toContain('could not be read');
  });

  it('reuses a fresh review, reviews the rest and leaves out closed pull requests', async () => {
    const t = setup();
    const fresh = await t.add(5);
    const stale = await t.add(6);
    const closed = await t.add(7);
    await t.store.start(fresh.id, 'single');
    await wait(() => t.started.length === 1);
    t.finish(fresh.id);
    await wait(() => t.store.get(fresh.id).runs[0]?.state === 'done');
    await t.store.start(stale.id, 'single');
    await wait(() => t.started.length === 2);
    t.finish(stale.id);
    await wait(() => t.store.get(stale.id).runs[0]?.state === 'done');
    t.heads.set(6, NEW_SHA);
    t.closed.add(7);
    t.started.length = 0;

    const group = await t.groups.start(KEY);
    expect(group.members.map((member) => member.reviewId).sort()).toEqual([fresh.id, stale.id].sort());
    await wait(() => t.started.length === 1);
    expect(t.started[0]!.reviewId).toBe(stale.id);
    expect(t.started[0]!.prompt).toContain('Prices round to two decimals');
    expect(group.members.find((member) => member.reviewId === fresh.id)).toMatchObject({ state: 'reused', source: 'reused' });
    expect(t.store.get(closed.id).runs).toHaveLength(0);
    expect(t.store.get(fresh.id).runs).toHaveLength(1);
    t.finish(stale.id);
    await wait(() => group.state === 'synthesizing');
    expect(group.members.find((member) => member.reviewId === stale.id)?.state).toBe('done');
  });

  it(`reviews at most ${GROUP_CONCURRENCY} pull requests at once`, async () => {
    const t = setup();
    const reviews = [];
    for (let number = 1; number <= 5; number += 1) reviews.push(await t.add(number));
    const group = await t.groups.start(KEY);
    await wait(() => t.started.length === GROUP_CONCURRENCY);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(t.started).toHaveLength(3);
    const running = () => t.started.filter((item) => t.states.get(item.id) === 'running').length;
    expect(running()).toBe(3);
    t.finish(t.started[0]!.reviewId!);
    await wait(() => t.started.length === 4);
    expect(running()).toBeLessThanOrEqual(3);
    t.finish(t.started[1]!.reviewId!);
    await wait(() => t.started.length === 5);
    for (const item of t.started.slice(2)) if (t.states.get(item.id) === 'running') t.finish(item.reviewId!);
    await wait(() => group.state === 'synthesizing');
    expect(t.started.filter((item) => item.reviewId)).toHaveLength(5);
    expect(new Set(t.started.map((item) => item.reviewId).filter(Boolean)).size).toBe(5);
    expect(reviews).toHaveLength(5);
  });

  it('compares the pull requests in one session of its own, with the criteria, and caps the verdict by their coverage', async () => {
    const t = setup();
    const a = await t.add(5);
    const b = await t.add(6);
    const group = await t.groups.start(KEY);
    await wait(() => t.started.length === 2);
    t.finish(a.id);
    t.finish(b.id, 'APPROVE_WITH_CHANGES');
    await wait(() => group.state === 'synthesizing');
    await wait(() => t.started.some((item) => item.groupId === group.id));
    const synthesis = t.started.find((item) => item.groupId === group.id)!;
    expect(synthesis.reviewId).toBeUndefined();
    expect(synthesis.prompt).toContain('Prices round to two decimals');
    expect(synthesis.prompt).toContain('acme/widgets#5');
    expect(synthesis.prompt).toContain('acme/widgets#6');
    expect(synthesis.prompt).toContain('nothing you write is posted');
    write(paths.reviewGroupDir(group.id), 'synthesis.json', {
      version: 1, verdict: 'APPROVE', summary: 'Mostly there.',
      coverage: [
        { id: 'AC1', issue: KEY, criterion: 'Prices round to two decimals', status: 'covered', prs: ['acme/widgets#5'], evidence: 'src/a.ts:3' },
        { id: 'AC2', issue: KEY, criterion: 'A price can be reset', status: 'not-covered', prs: [], evidence: 'No pull request does it.' },
      ],
      findings: [{ id: 'X1', severity: 'major', title: 'Reset is missing', problem: 'No reset.', pr: 'acme/widgets#6' }],
    });
    t.states.set(synthesis.id, 'idle');
    await wait(() => group.state === 'done');
    expect(group.synthesis?.verdict).toBe('REVISE');
    expect(group.synthesis?.coverage.map((item) => item.status)).toEqual(['covered', 'not-covered']);
    expect(group.synthesis?.findings[0]?.reviewId).toBe(b.id);
    expect(group.sessionId).toBe(synthesis.id);
  });

  it('fails the group when the comparison does not list the criteria, and keeps the reviews', async () => {
    const t = setup();
    const a = await t.add(5);
    const group = await t.groups.start(KEY);
    await wait(() => t.started.length === 1);
    t.finish(a.id);
    await wait(() => t.started.some((item) => item.groupId === group.id));
    write(paths.reviewGroupDir(group.id), 'synthesis.json', { version: 1, verdict: 'APPROVE', summary: 'Fine.', coverage: [], findings: [] });
    t.states.set(t.started.find((item) => item.groupId === group.id)!.id, 'idle');
    await wait(() => group.state === 'error');
    expect(group.error).toContain('each acceptance criterion');
    expect(t.store.get(a.id).runs[0]?.state).toBe('done');
  });

  it('waits for a review the user started themselves and leaves it running when the group is stopped', async () => {
    const t = setup();
    const a = await t.add(5);
    const own = await t.store.start(a.id, 'single');
    await wait(() => t.started.length === 1);
    const group = await t.groups.start(KEY);
    await wait(() => group.members[0]?.state === 'running');
    expect(group.members[0]).toMatchObject({ source: 'adopted', runId: own.id });
    expect(t.started).toHaveLength(1);
    await t.groups.stop(group.id);
    await wait(() => group.state === 'stopped');
    expect(t.store.get(a.id).runs[0]?.state).toBe('running');
    expect(t.states.get('s1')).toBe('running');
  });

  it('keeps the per-pull-request button working while a group runs, and lets the group see the result', async () => {
    const t = setup();
    const a = await t.add(5);
    await t.add(6);
    const group = await t.groups.start(KEY);
    await wait(() => t.started.length === 2);
    // The group's own run is going: a second one is refused as before, it is not queued behind the group.
    await expect(t.store.start(a.id, 'single')).rejects.toMatchObject({ status: 409 });
    t.finish(a.id);
    await wait(() => t.groups.get(group.id).members.find((member) => member.reviewId === a.id)?.state === 'done');
    const again = await t.store.start(a.id, 'single');
    expect(again.criteria?.status).toBe('read');
    expect(group.state).toBe('reviewing');
  });

  it('marks a group that was going when the engine stopped as interrupted', async () => {
    const t = setup();
    await t.add(5);
    const group = await t.groups.start(KEY);
    await wait(() => t.started.length === 1);
    t.groups.close();
    const reread = new ReviewGroups({ reviews: t.store, sessions: t.port, criteria: async () => { throw new Error('unused'); }, pollMs: 5 });
    open.push(reread);
    expect(reread.get(group.id).state).toBe('interrupted');
  });
});

describe('the verdict of a group', () => {
  it('is never better than the coverage or the single reviews allow', () => {
    expect(groupVerdict('APPROVE', [{ status: 'covered' }], ['APPROVE'])).toBe('APPROVE');
    expect(groupVerdict('APPROVE', [{ status: 'partly' }], ['APPROVE'])).toBe('APPROVE_WITH_CHANGES');
    expect(groupVerdict('APPROVE', [{ status: 'cannot-tell' }], [])).toBe('APPROVE_WITH_CHANGES');
    expect(groupVerdict('APPROVE_WITH_CHANGES', [{ status: 'not-covered' }], [])).toBe('REVISE');
    expect(groupVerdict('APPROVE', [{ status: 'covered' }], ['REVISE'])).toBe('REVISE');
    expect(groupVerdict('MAYBE', [], [])).toBeNull();
  });

  it('says in the summary that skipped criteria were not checked', () => {
    const dir = path.join(root, 'syn');
    write(dir, 'synthesis.json', { verdict: 'APPROVE', summary: 'Looks right.', coverage: [], findings: [] });
    const criteria: ReviewCriteria = { status: 'skipped', issues: [], problems: [{ key: KEY, reason: 'Jira answered 401.' }] };
    const result = readSynthesis(dir, { criteria }, []);
    expect(typeof result).toBe('object');
    expect((result as { summary: string }).summary).toContain('Jira answered 401.');
    expect((result as { summary: string }).summary).toContain('not checked');
  });
});

describe('what a review costs', () => {
  const session = (id: string, extra: Partial<CostSession>): CostSession => ({ id, costUsd: 0, ...extra } as CostSession);

  it('adds a review\'s sessions, their sub-agents and side chats, and counts nothing twice', () => {
    const sessions: CostSession[] = [
      session('s1', { reviewId: 'r1', costUsd: 1, credits: 10 }),
      session('s2', { reviewId: 'r1', costUsd: 2 }),
      session('sub', { parentId: 's1', costUsd: 0.5, credits: 5 }),
      session('side', { sideOf: 's2', costUsd: 0.25 }),
      session('other', { reviewId: 'r2', costUsd: 4 }),
      session('syn', { groupId: 'g1', costUsd: 3, credits: 30 }),
      session('plain', { costUsd: 99 }),
    ];
    const costs = new ReviewCosts({ sessions: () => sessions, file: () => path.join(root, 'cost.json') });
    const all = costs.all();
    expect(all.reviews.get('r1')).toEqual({ usd: 3.75, credits: 15 });
    expect(all.reviews.get('r2')).toEqual({ usd: 4 });
    expect(all.groups.get('g1')).toEqual({ usd: 3, credits: 30 });
    expect(all.reviews.has('plain')).toBe(false);
    // A PBI total takes each review id once, then the synthesis sessions of its groups.
    const total = sumCosts([all.reviews.get('r1'), all.reviews.get('r2'), all.groups.get('g1')]);
    expect(total).toEqual({ usd: 10.75, credits: 45 });
    expect(sumCosts([undefined, null])).toBeNull();
    expect(costTagOf(sessions[2]!, new Map(sessions.map((item) => [item.id, item])))).toEqual({ reviewId: 'r1' });
  });

  it('keeps what deleted sessions cost, until the review itself is deleted', () => {
    let sessions: CostSession[] = [session('s1', { reviewId: 'r1', costUsd: 1, credits: 2 }), session('sub', { parentId: 's1', costUsd: 0.5 })];
    const costs = new ReviewCosts({ sessions: () => sessions, file: () => path.join(root, 'cost.json') });
    const sub = sessions[1]!;
    sessions = [sessions[0]!];
    costs.keep(sub, sessions);
    expect(costs.all().reviews.get('r1')).toEqual({ usd: 1.5, credits: 2 });
    const first = sessions[0]!;
    sessions = [];
    costs.keep(first, []);
    expect(costs.all().reviews.get('r1')).toEqual({ usd: 1.5, credits: 2 });
    expect(new ReviewCosts({ sessions: () => [], file: () => path.join(root, 'cost.json') }).all().reviews.get('r1')).toEqual({ usd: 1.5, credits: 2 });
    costs.forget('r1');
    expect(costs.all().reviews.has('r1')).toBe(false);
  });

  it('shows no cost at all, not zero, for a review nothing was spent on', () => {
    const costs = new ReviewCosts({ sessions: () => [session('s1', { reviewId: 'r1', costUsd: 0 })], file: () => path.join(root, 'cost.json') });
    expect(costs.all().reviews.size).toBe(0);
  });
});
