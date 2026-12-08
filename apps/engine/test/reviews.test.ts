import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Scope, SessionState } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';
import {
  ReviewStore,
  addressedPrompt,
  buildThreads,
  commentableLines,
  judgePrompt,
  readFindings,
  reviewerPrompt,
  type ReviewGithub,
  type ReviewSessionPort,
} from '../src/reviews.js';
import type { GhReviewComment } from '../src/github.js';

const SHA = 'a'.repeat(40);
const NEW_SHA = 'b'.repeat(40);
const PATCH = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,4 @@',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 3;',
  '+const c = 4;',
  ' export { a };',
  '@@ -20,2 +21,2 @@',
  ' function f() {',
  '-  return old;',
  '+  return next;',
].join('\n');

let root = '';
let cwd = '';
const open: ReviewStore[] = [];

beforeEach(() => {
  root = tempDir('reviews-');
  cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
});

afterEach(() => {
  for (const store of open.splice(0)) store.close();
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

interface Started {
  id: string;
  prompt: string;
  presetId: string;
  skills: string[];
  writableDirs: string[];
}

/** A review store with fake GitHub and sessions. Sessions stay running until the test ends them. */
function setup() {
  const scope = { id: 'sc_1', kind: 'folder', label: 'repo', path: cwd } as unknown as Scope;
  const states = new Map<string, SessionState>();
  const started: Started[] = [];
  const resumed: Array<{ id: string; prompt: string }> = [];
  const stopped: string[] = [];
  const port: ReviewSessionPort = {
    async start(input) {
      const id = `s${started.length + 1}`;
      started.push({ id, prompt: input.prompt, presetId: input.presetId, skills: input.skills, writableDirs: input.writableDirs });
      states.set(id, 'running');
      return id;
    },
    async resume(id, prompt) {
      resumed.push({ id, prompt });
      states.set(id, 'running');
    },
    state: (id) => states.get(id) ?? null,
    async stop(id) {
      stopped.push(id);
      states.set(id, 'idle');
    },
  };
  let head = SHA;
  const submitted: unknown[] = [];
  const comments: GhReviewComment[] = [];
  const fakeGithub: ReviewGithub = {
    prView: async ({ number }) => ({ number, title: 'Widgets', url: `https://h.example/acme/widgets/pull/${number}`, isDraft: false, state: 'OPEN', headRefOid: head }),
    prDiff: async () => [{ path: 'src/a.ts', added: 3, removed: 2, patch: PATCH }],
    prReviewComments: async () => comments,
    reviewInlineComments: async () => [{ id: 901, path: 'src/a.ts', line: 2, body: 'inline one', html_url: 'https://h.example/acme/widgets/pull/5#discussion_r901' }],
    submitReview: async (input) => {
      submitted.push(input);
      return { id: 77, html_url: 'https://h.example/acme/widgets/pull/5#pullrequestreview-77' };
    },
    replyToComment: async () => undefined,
    viewerLogin: async () => 'me',
  };
  const make = () => {
    const store = new ReviewStore({ get: () => scope, ensureCwd: async () => cwd }, port, { github: fakeGithub, pollMs: 5 });
    open.push(store);
    return store;
  };
  return {
    store: make(),
    make,
    started,
    resumed,
    stopped,
    submitted,
    comments,
    end: (id: string, state: SessionState = 'idle') => states.set(id, state),
    moveHead: (sha: string) => { head = sha; },
  };
}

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

describe('review runs', () => {
  it('a single review runs one read-only reviewer with the pr-review skill and keeps its findings', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    const run = await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 1);
    const [reviewer] = t.started;
    expect(reviewer!.presetId).toBe('code-reviewer');
    expect(reviewer!.skills).toEqual(['pr-review']);
    expect(reviewer!.writableDirs).toHaveLength(1);
    expect(reviewer!.prompt).toContain(SHA);
    write(reviewer!.writableDirs[0]!, 'findings.json', { verdict: 'REVISE', findings: [{ id: 'B1', severity: 'blocker', file: 'src/a.ts', line: 2, problem: 'broken' }] });
    t.end('s1');
    await wait(() => t.store.get(review.id).runs[0]!.state === 'done');
    const done = t.store.get(review.id).runs[0]!;
    expect(done.id).toBe(run.id);
    expect(done.headSha).toBe(SHA);
    expect(done.verdict).toBe('REVISE');
    expect(done.findings?.[0]?.id).toBe('B1');
    expect(done.finishedAt).toBeTruthy();
  });

  it('a complex review runs two isolated reviewers, then a judge that reads both', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    await t.store.start(review.id, 'complex');
    await wait(() => t.started.length === 2);
    const [a, b] = t.started;
    expect(a!.writableDirs[0]).not.toBe(b!.writableDirs[0]);
    expect(a!.prompt).toContain('one of two reviewers');
    t.end('s1');
    t.end('s2', 'error');
    await wait(() => t.started.length === 3);
    const judge = t.started[2]!;
    expect(judge.prompt).toContain(a!.writableDirs[0]!);
    expect(judge.prompt).toContain('this reviewer failed');
    write(judge.writableDirs[0]!, 'findings.json', { verdict: 'APPROVE', findings: [] });
    t.end('s3');
    await wait(() => t.store.get(review.id).runs[0]!.state === 'done');
    const run = t.store.get(review.id).runs[0]!;
    expect(run.judgeSessionId).toBe('s3');
    expect(run.slots?.map((slot) => slot.state)).toEqual(['done', 'error', 'done']);
  });

  it('stopping a run stops its sessions and ends it as stopped', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    const run = await t.store.start(review.id, 'complex');
    await wait(() => t.started.length === 2);
    await t.store.stop(review.id, run.id);
    expect(t.stopped.sort()).toEqual(['s1', 's2']);
    await wait(() => t.store.get(review.id).runs[0]!.state === 'stopped');
    expect(t.started).toHaveLength(2);
    expect(t.store.get(review.id).runs[0]!.slots?.map((slot) => slot.state)).toEqual(['stopped', 'stopped', 'stopped']);
    // A stopped run no longer blocks a new one.
    await t.store.start(review.id, 'single');
  });

  it('a run that was going when the engine stopped is interrupted, then resumable or discardable', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    const run = await t.store.start(review.id, 'complex');
    await wait(() => t.started.length === 2);
    t.end('s1');
    await wait(() => t.store.get(review.id).runs[0]!.slots?.[0]?.state === 'done');

    // The engine restarts: the old loops let go, a new store reads the same file.
    t.store.close();
    const after = t.make();
    const interrupted = after.get(review.id).runs[0]!;
    expect(interrupted.state).toBe('interrupted');
    expect(interrupted.slots?.map((slot) => slot.state)).toEqual(['done', 'stopped', 'pending']);
    expect(() => after.discard(review.id, 'nope')).toThrow(/no such review run/);

    after.resume(review.id, run.id);
    await wait(() => t.resumed.length === 1);
    expect(t.resumed[0]!.id).toBe('s2');
    expect(t.resumed[0]!.prompt).toMatch(/engine stopped/);
    expect(() => after.resume(review.id, run.id)).toThrow(/Only an interrupted run/);
    t.end('s2');
    await wait(() => t.started.length === 3);
    t.end('s3');
    await wait(() => after.get(review.id).runs[0]!.state === 'done');

    const second = await after.start(review.id, 'single');
    expect(() => after.discard(review.id, second.id)).toThrow(/Stop the run/);
    await after.stop(review.id, second.id);
    await wait(() => after.get(review.id).runs[0]!.state === 'stopped');
    after.discard(review.id, second.id);
    expect(after.get(review.id).runs.map((item) => item.id)).toEqual([run.id]);
  });

  it('keeps the newest ten runs and always the last completed review', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    const first = await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 1);
    t.end('s1');
    await wait(() => t.store.get(review.id).runs[0]!.state === 'done');
    for (let index = 0; index < 11; index += 1) {
      const run = await t.store.start(review.id, 'single');
      await wait(() => t.started.length === index + 2);
      await t.store.stop(review.id, run.id);
      await wait(() => t.store.get(review.id).runs[0]!.state === 'stopped');
    }
    const runs = t.store.get(review.id).runs;
    expect(runs).toHaveLength(10);
    expect(runs.at(-1)!.id).toBe(first.id);
  });

  it('refuses a second run while one is going, and removing a review while it runs', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    await t.store.start(review.id, 'single');
    await expect(t.store.start(review.id, 'single')).rejects.toThrow(/already running/);
    expect(() => t.store.remove(review.id)).toThrow(/stop it first/);
  });
});

describe('submitting and the posted list', () => {
  it('posts inline comments on diff lines, the others in the review text, and keeps the posted list with links', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'inline one' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 40, body: 'outside the diff' });
    expect(() => t.store.addDraft(review.id, { path: 'src/a.ts', line: 1, body: '  ' })).toThrow(/empty/);
    const result = await t.store.submit(review.id, { event: 'REQUEST_CHANGES', body: 'Please look' });
    expect(result).toMatchObject({ inline: 1, inReviewText: 1 });
    const sent = t.submitted[0] as { submission: { event: string; commitId: string; body: string; comments: unknown[] } };
    expect(sent.submission.commitId).toBe(SHA);
    expect(sent.submission.comments).toEqual([{ path: 'src/a.ts', line: 2, body: 'inline one' }]);
    expect(sent.submission.body).toMatch(/Please look[\s\S]*outside the diff/);
    const stored = t.store.get(review.id);
    expect(t.store.drafts(review.id)).toHaveLength(0);
    expect(stored.posted.map((item) => [item.body, item.ghId, !!item.url, !!item.inReviewText])).toEqual([
      ['inline one', 901, true, false],
      ['outside the diff', null, true, true],
    ]);
    expect(stored.posted[0]!.url).toContain('discussion_r901');
    expect(stored.submissions[0]).toMatchObject({ event: 'REQUEST_CHANGES', inline: 1, count: 2 });
    await expect(t.store.submit(review.id, { event: 'COMMENT' })).rejects.toThrow(/Write a summary/);
  });

  it('asks for confirmation when the head moved since a draft was written', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'old' });
    t.moveHead(NEW_SHA);
    expect(await t.store.headCheck(review.id)).toMatchObject({ headSha: NEW_SHA, stale: 1, from: SHA });
    await expect(t.store.submit(review.id, { event: 'COMMENT' })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/new commits.*aaaaaaa → bbbbbbb/) });
    expect(t.submitted).toHaveLength(0);
    await t.store.submit(review.id, { event: 'COMMENT', force: true });
    expect(t.submitted).toHaveLength(1);
    expect(t.store.get(review.id).posted[0]!.sha).toBe(NEW_SHA);
  });
});

describe('addressed checks', () => {
  it('groups GitHub comments into threads, flags outdated ones and links them to posted comments', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'inline one' });
    await t.store.submit(review.id, { event: 'COMMENT' });
    t.comments.push(
      { id: 901, path: 'src/a.ts', line: null, original_line: 2, body: 'inline one', user: { login: 'me' } },
      { id: 902, path: 'src/a.ts', line: 3, body: 'fixed in abc', in_reply_to_id: 901, user: { login: 'author' } },
      { id: 950, path: 'src/b.ts', line: 7, body: 'someone else', user: { login: 'other' } },
    );
    const { viewer, threads } = await t.store.threads(review.id);
    expect(viewer).toBe('me');
    expect(threads).toHaveLength(2);
    expect(threads[0]).toMatchObject({ id: 901, outdated: true, line: 2, mine: true, postedId: t.store.get(review.id).posted[0]!.id });
    expect(threads[0]!.replies.map((reply) => reply.body)).toEqual(['fixed in abc']);
    expect(threads[1]).toMatchObject({ id: 950, outdated: false, mine: false, postedId: null });
  });

  it('marks posted comments and GitHub threads by hand', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'inline one' });
    await t.store.submit(review.id, { event: 'COMMENT' });
    const postedId = t.store.get(review.id).posted[0]!.id;
    t.store.mark(review.id, { postedId, status: 'addressed' });
    expect(t.store.get(review.id).posted[0]!.addressed).toMatchObject({ status: 'addressed', manual: true });
    // A thread id that is a posted comment's GitHub id marks that comment.
    t.store.mark(review.id, { threadId: 901, status: 'partial' });
    expect(t.store.get(review.id).posted[0]!.addressed?.status).toBe('partial');
    t.store.mark(review.id, { threadId: 950, status: 'not-addressed' });
    expect(t.store.get(review.id).threadStatus['950']?.status).toBe('not-addressed');
    t.store.mark(review.id, { threadId: 950, status: null });
    expect(t.store.get(review.id).threadStatus['950']).toBeUndefined();
    expect(() => t.store.mark(review.id, { postedId, status: 'nope' as never })).toThrow(/Invalid status/);
    expect(() => t.store.mark(review.id, { postedId: 'missing', status: 'addressed' })).toThrow(/no such comment/);
  });

  it('a check session records what it decided for each posted comment and thread', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    await expect(t.store.checkAddressed(review.id)).rejects.toThrow(/no posted comments/);
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'fix this' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 3, body: 'and this' });
    await t.store.submit(review.id, { event: 'COMMENT' });
    t.comments.push({ id: 950, path: 'src/b.ts', line: 7, body: 'thread from github', user: { login: 'me' } });
    const posted = t.store.get(review.id).posted;
    const check = await t.store.checkAddressed(review.id, { postedIds: [posted[0]!.id, posted[1]!.id], threadIds: [950] });
    const session = t.started.at(-1)!;
    expect(session.prompt).toContain('fix this');
    expect(session.prompt).toContain('thread from github');
    expect(session.writableDirs).toHaveLength(1);
    await expect(t.store.checkAddressed(review.id)).rejects.toThrow(/already running/);
    write(session.writableDirs[0]!, 'addressed.json', {
      results: [
        { id: posted[0]!.id, status: 'addressed', evidence: 'src/a.ts:2 now checks null' },
        { id: posted[1]!.id, status: 'not-addressed', evidence: 'unchanged' },
        { id: '950', status: 'partial', evidence: 'half' },
        { id: 'nope', status: 'addressed' },
      ],
    });
    t.end(session.id);
    await wait(() => t.store.get(review.id).checks[0]!.state === 'done');
    const after = t.store.get(review.id);
    expect(after.checks[0]).toMatchObject({ id: check.id, answered: 3 });
    expect(after.posted[0]!.addressed).toMatchObject({ status: 'addressed', checkId: check.id });
    expect(after.posted[1]!.addressed?.status).toBe('not-addressed');
    expect(after.threadStatus['950']?.status).toBe('partial');
  });

  it('a check that was running when the engine stopped is interrupted', async () => {
    const t = setup();
    const review = await t.store.add({ scopeId: 'sc_1', url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'x' });
    await t.store.submit(review.id, { event: 'COMMENT' });
    await t.store.checkAddressed(review.id);
    t.store.close();
    expect(t.make().get(review.id).checks[0]!.state).toBe('interrupted');
  });
});

describe('review helpers', () => {
  it('only added and context lines inside a hunk can get an inline comment', () => {
    const lines = commentableLines(PATCH);
    expect([...lines].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 21, 22]);
    expect(commentableLines('')).toEqual(new Set());
  });

  it('cleans up findings.json and falls back to the Markdown verdict', () => {
    const dir = path.join(root, 'f');
    write(dir, 'findings.json', { verdict: 'REVISE', findings: [{ id: 'X', severity: 'weird', file: 'a', line: -3, problem: 'p' }, null] });
    const read = readFindings(dir);
    expect(read.verdict).toBe('REVISE');
    expect(read.findings).toEqual([{ id: 'X', severity: 'minor', file: 'a', line: null, problem: 'p', fix: undefined, code: undefined, reviewers: undefined }]);
    const md = path.join(root, 'm');
    write(md, 'review.md', '# Review\n\nVERDICT: APPROVE_WITH_CHANGES\n');
    expect(readFindings(md)).toEqual({ findings: [], verdict: 'APPROVE_WITH_CHANGES' });
  });

  it('the prompts keep reviewers read-only and apart, and send the judge to both folders', () => {
    const review = { id: 'r', number: 5, host: 'h.example', repo: 'acme/widgets', title: 'T', url: '', createdAt: '', runs: [] };
    const a = reviewerPrompt(review, { headSha: SHA }, '/out/a', 'a');
    expect(a).toMatch(/read-only by policy/);
    expect(a).toMatch(/pr-review skill/);
    expect(a).toContain('/out/a');
    expect(reviewerPrompt(review, { headSha: SHA }, '/out', 'review')).not.toMatch(/one of two reviewers/);
    const judge = judgePrompt(review, { headSha: SHA }, [{ label: 'Reviewer A', dir: '/out/a', failed: false }, { label: 'Reviewer B', dir: '/out/b', failed: true }], '/out/j');
    expect(judge).toContain('/out/a');
    expect(judge).toMatch(/\/out\/b \(this reviewer failed/);
    expect(addressedPrompt(review, SHA, [{ id: 'c1', path: 'src/a.ts', line: 2, body: 'hm', sha: SHA }], '/out/c')).toMatch(/addressed\.json/);
  });

  it('a thread without a posted comment takes its stored status', () => {
    const threads = buildThreads([{ id: 1, path: 'a', line: 3, body: 'x', user: { login: 'me' } }], { posted: [], threadStatus: { 1: { status: 'unclear', evidence: '', at: '' } } }, 'me');
    expect(threads[0]).toMatchObject({ mine: true, addressed: { status: 'unclear' } });
  });
});
