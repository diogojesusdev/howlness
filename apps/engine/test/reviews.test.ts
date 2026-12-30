import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReviewConfiguration, Scope, SessionState } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';
import {
  ReviewStore,
  addressedPrompt,
  buildThreads,
  changedRanges,
  commentLineInDiff,
  commentableLines,
  itemFreshness,
  judgePrompt,
  readFindings,
  reviewerPrompt,
  slotConfiguration,
  type ReviewGithub,
  type ReviewSessionPort,
} from '../src/reviews.js';
import { reviewPrDetails, toPullRequest, type GhReviewComment } from '../src/github.js';
import { paths } from '../src/paths.js';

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
  scopeId: string;
  prompt: string;
  presetId: string;
  skills: string[];
  configuration?: ReviewConfiguration;
}

/** The folder a single review's reviewer writes into: `paths.reviews()/<review>/<run>/review`. */
const reviewFolder = (reviewId: string, runId: string, slot: 'review' | 'judge' | 'a' | 'b' = 'review'): string =>
  path.join(paths.reviews(), reviewId, runId, slot === 'review' ? 'review' : slot === 'judge' ? 'judge' : `review-${slot}`);

/** A review store with fake GitHub and sessions. Sessions stay running until the test ends them. */
function setup(options: { folderFor?: { scope: Scope; host: string; repo: string } } = {}) {
  const scope = { id: 'sc_1', kind: 'folder', label: 'repo', path: cwd } as unknown as Scope;
  let folderFor = options.folderFor ?? null;
  const added: Array<{ kind: string; host?: string; repo?: string }> = [];
  const states = new Map<string, SessionState>();
  const failures = new Map<string, string>();
  const started: Started[] = [];
  const resumed: Array<{ id: string; prompt: string }> = [];
  const stopped: string[] = [];
  const port: ReviewSessionPort = {
    async start(input) {
      const id = `s${started.length + 1}`;
      started.push({ id, scopeId: input.scope.id, prompt: input.prompt, presetId: input.presetId, skills: input.skills, configuration: input.configuration });
      states.set(id, 'running');
      return id;
    },
    async resume(id, prompt) {
      resumed.push({ id, prompt });
      states.set(id, 'running');
    },
    state: (id) => states.get(id) ?? null,
    lastFailure: (id) => failures.get(id) ?? null,
    async stop(id) {
      stopped.push(id);
      states.set(id, 'idle');
    },
  };
  let head = SHA;
  const submitted: unknown[] = [];
  const comments: GhReviewComment[] = [];
  const compared: Array<{ base: string; head: string }> = [];
  const singles: Array<{ comment: { path: string; line: number; startLine?: number | null; body: string; commitId: string } }> = [];
  const general: Array<{ body: string }> = [];
  let compareFiles: Array<{ filename: string; status?: string; previous_filename?: string; patch?: string }> = [];
  let compareFails = false;
  let jiraHits: { prs: Array<{ host: string; repo: string; number: number }>; notes: string[] } = { prs: [], notes: [] };
  const jiraSearches: string[] = [];
  const fakeGithub: ReviewGithub = {
    listPullRequests: async () => [],
    prView: async ({ number }) => ({ number, title: 'Widgets', url: `https://h.example/acme/widgets/pull/${number}`, isDraft: false, state: 'OPEN', headRefName: 'feature/PROJ-128282-widgets', headRefOid: head }),
    prDiff: async () => [{ path: 'src/a.ts', added: 3, removed: 2, patch: PATCH }],
    prReviewComments: async () => comments,
    reviewInlineComments: async () => [{ id: 901, path: 'src/a.ts', line: 2, body: 'inline one', html_url: 'https://h.example/acme/widgets/pull/5#discussion_r901' }],
    submitReview: async (input) => {
      submitted.push(input);
      return { id: 77, html_url: 'https://h.example/acme/widgets/pull/5#pullrequestreview-77' };
    },
    replyToComment: async () => undefined,
    viewerLogin: async () => 'me',
    userName: async () => null,
    compareCommits: async (input) => {
      compared.push(input);
      if (compareFails) throw new Error('404 Not Found');
      return compareFiles;
    },
    postReviewComment: async (input) => {
      singles.push(input);
      return { id: 500 + singles.length, html_url: `https://h.example/acme/widgets/pull/5#discussion_r${500 + singles.length}` };
    },
    postIssueComment: async (input) => {
      general.push(input);
      return { html_url: 'https://h.example/acme/widgets/pull/5#issuecomment-1' };
    },
  };
  const make = () => {
    const store = new ReviewStore({
      get: () => scope,
      add: (input: { kind: string; host?: string; repo?: string }) => { added.push(input); return scope; },
      ensureCwd: async () => cwd,
      folderForRepo: async (host: string, repo: string) => {
        if (!folderFor) return null;
        const norm = (value: string) => value.replace(/\.git$/i, '').toLowerCase();
        return host.toLowerCase() === folderFor.host.toLowerCase() && norm(repo) === norm(folderFor.repo) ? folderFor.scope : null;
      },
    } as never, port, {
      github: fakeGithub,
      pollMs: 5,
      orderWaitMs: 50,
      searchJira: async (key) => {
        jiraSearches.push(key);
        return jiraHits;
      },
    });
    open.push(store);
    return store;
  };
  return {
    store: make(),
    fakeGithub,
    make,
    added,
    setFolderFor: (next: { scope: Scope; host: string; repo: string } | null) => { folderFor = next; },
    started,
    resumed,
    stopped,
    submitted,
    comments,
    compared,
    singles,
    general,
    setCompare: (files: typeof compareFiles) => { compareFiles = files; },
    failCompare: () => { compareFails = true; },
    setFailure: (id: string, reason: string) => failures.set(id, reason),
    setJiraSearch: (value: { prs: Array<{ host: string; repo: string; number: number }>; notes: string[] }) => { jiraHits = value; },
    jiraSearches,
    end: (id: string, state: SessionState = 'idle') => states.set(id, state),
    moveHead: (sha: string) => { head = sha; },
  };
}

describe('pending GitHub review drafts', () => {
  async function pendingDraft() {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'inline one' });
    const pending = { id: 77, node_id: 'PRR_77', html_url: review.url, body: 'Summary', state: 'PENDING' };
    let comments: GhReviewComment[] = [{ id: 901, path: 'src/a.ts', line: 2, body: 'inline one' }];
    const additions: number[] = [];
    const deletions: number[] = [];
    const submissions: number[] = [];
    t.fakeGithub.createPendingReview = async () => pending;
    t.fakeGithub.pendingReview = async () => pending;
    t.fakeGithub.updatePendingReview = async (_ref, _id, body) => { pending.body = body; };
    t.fakeGithub.editPendingComment = async () => undefined;
    t.fakeGithub.reviewInlineComments = async () => comments;
    t.fakeGithub.addPendingComment = async (_ref, _id, comment) => {
      const id = 902 + additions.length;
      additions.push(id);
      comments.push({ id, path: comment.path, line: comment.line, body: comment.body });
      return id;
    };
    t.fakeGithub.removePendingComment = async (_ref, id) => {
      deletions.push(id);
      comments = comments.filter((comment) => comment.id !== id);
    };
    t.fakeGithub.submitPendingReview = async (_ref, id) => {
      submissions.push(id);
      return { id, html_url: review.url };
    };
    await t.store.saveDraft(review.id, 'Summary');
    return { ...t, review, pending, additions, deletions, submissions };
  }

  it('keeps a summary written late until the review is submitted, because GitHub refuses it on a review that has none', async () => {
    const t = await pendingDraft();
    t.pending.body = '';
    t.store.get(t.review.id).pendingReview!.body = '';
    const sent: string[] = [];
    t.fakeGithub.updatePendingReview = async () => { throw new Error('Could not edit a review with a missing body.'); };
    t.fakeGithub.submitPendingReview = async (_ref, id, _event, body) => { sent.push(body); return { id, html_url: t.review.url }; };
    expect((await t.store.saveDraft(t.review.id, 'Written at the end')).summary).toBe('Written at the end');
    await t.store.submit(t.review.id, { event: 'COMMENT', body: 'Written at the end' });
    expect(sent).toEqual(['Written at the end']);
  });

  it('appends and deletes inline comments within the same pending review', async () => {
    const t = await pendingDraft();
    t.store.addDraft(t.review.id, { path: 'src/a.ts', line: 3, body: 'Second comment' });
    await t.store.saveDraft(t.review.id, 'Summary');
    await t.store.saveDraft(t.review.id, 'Summary');
    expect(t.additions).toEqual([902]);
    await t.store.removeDraft(t.review.id, t.store.drafts(t.review.id)[0]!.id);
    expect(t.deletions).toEqual([901]);
    expect(t.make().drafts(t.review.id)).toHaveLength(1);
  });

  it('saves a reply draft into the pending review, edits it, and keeps it out of the summary', async () => {
    const t = await pendingDraft();
    const replies: { node: string; inReplyTo: string; body: string }[] = [];
    const edits: number[] = [];
    t.fakeGithub.addPendingReply = async (_ref, node, inReplyTo, body) => {
      replies.push({ node, inReplyTo, body });
      return 950;
    };
    t.fakeGithub.editPendingComment = async (_ref, id) => { edits.push(id); };
    const base = t.fakeGithub.reviewInlineComments!;
    t.fakeGithub.reviewInlineComments = async (input) => [...await base(input), ...(replies.length ? [{ id: 950, path: 'src/b.ts', line: 40, body: 'Agreed', in_reply_to_id: 500 }] : [])];
    t.store.addDraft(t.review.id, { path: 'src/b.ts', line: 40, body: 'Agreed', inReplyTo: 500, inReplyToNode: 'PRRC_500' });
    await t.store.saveDraft(t.review.id, 'Summary');
    expect(replies).toEqual([{ node: 'PRR_77', inReplyTo: 'PRRC_500', body: 'Agreed' }]);
    expect(t.pending.body).toBe('Summary');
    const reply = t.store.drafts(t.review.id).find((draft) => draft.inReplyTo)!;
    expect(reply.ghId).toBe(950);
    await t.store.saveDraft(t.review.id, 'Summary');
    expect(replies).toHaveLength(1);
    expect(edits).toEqual([]);
  });

  it('matches pending comments on GitHub Enterprise when only a diff position is returned', async () => {
    const t = await pendingDraft();
    t.fakeGithub.reviewInlineComments = async () => [{ id: 901, path: 'src/a.ts', line: null, original_line: null, position: 3, body: 'inline one' }];
    t.store.get(t.review.id).pendingReview = null;
    const draft = t.store.drafts(t.review.id)[0]!;
    delete draft.ghId;
    delete draft.ghBody;
    await t.store.saveDraft(t.review.id, 'Summary');
    expect(draft.ghId).toBe(901);
    expect(commentLineInDiff({ id: 1, path: 'src/a.ts', body: '', position: 9 }, PATCH)).toBe(22);
    expect(commentLineInDiff({ id: 1, path: 'src/a.ts', body: '', position: 8 }, PATCH)).toBeNull();
    delete draft.ghId;
    await t.store.saveDraft(t.review.id, 'Summary');
    expect(t.additions).toHaveLength(0);
    expect(draft.ghId).toBe(901);
  });

  it('submits the existing pending review without creating another review', async () => {
    const t = await pendingDraft();
    await t.store.submit(t.review.id, { event: 'COMMENT', body: 'Summary' });
    expect(t.submissions).toEqual([77]);
    expect(t.submitted).toHaveLength(0);
    expect(t.store.get(t.review.id).pendingReview).toBeNull();
    expect(t.store.get(t.review.id).posted[0]?.ghId).toBe(901);
    expect(t.store.drafts(t.review.id)).toHaveLength(0);
  });

  it('keeps local drafts recoverable after the pending review is discarded externally', async () => {
    const t = await pendingDraft();
    t.fakeGithub.pendingReview = async () => null;
    await expect(t.store.saveDraft(t.review.id, 'Summary')).rejects.toThrow('discarded on GitHub');
    expect(t.store.get(t.review.id).pendingReview).toBeNull();
    expect(t.store.drafts(t.review.id)[0]).toMatchObject({ body: 'inline one' });
    expect(t.store.drafts(t.review.id)[0]?.ghId).toBeUndefined();
    await t.store.saveDraft(t.review.id, 'Summary');
    expect(t.store.get(t.review.id).pendingReview?.id).toBe(77);
  });

  it('does not redraft published comments, but keeps unsaved edits after an external submission', async () => {
    const t = await pendingDraft();
    t.store.addDraft(t.review.id, { path: 'src/a.ts', line: 3, body: 'Second comment' });
    await t.store.saveDraft(t.review.id, 'Summary');
    const edited = t.store.drafts(t.review.id)[1]!;
    t.store.updateDraft(t.review.id, edited.id, 'Unsaved correction');
    t.pending.state = 'COMMENTED';
    await expect(t.store.saveDraft(t.review.id, 'Summary')).rejects.toThrow('submitted on GitHub');
    expect(t.store.get(t.review.id).pendingReview).toBeNull();
    expect(t.store.drafts(t.review.id)).toHaveLength(1);
    expect(t.store.drafts(t.review.id)[0]?.body).toBe('Unsaved correction');
    expect(t.store.drafts(t.review.id)[0]?.ghId).toBeUndefined();
  });

  it('refuses to duplicate an outdated saved inline comment in the summary', async () => {
    const t = await pendingDraft();
    t.moveHead(NEW_SHA);
    t.fakeGithub.prDiff = async () => [];
    await expect(t.store.saveDraft(t.review.id, 'Summary', true)).rejects.toThrow('avoid posting it twice');
    expect(t.pending.body).toBe('Summary');
    expect(t.store.drafts(t.review.id)[0]?.ghId).toBe(901);
  });

  it('creates a pending review without submitting, then edits its existing comment instead of duplicating it', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'inline one' });
    const created: unknown[] = [];
    const edits: unknown[] = [];
    const bodies: string[] = [];
    let body = 'Summary';
    let commentBody = 'inline one';
    t.fakeGithub.createPendingReview = async (_ref, input) => {
      created.push(input);
      return { id: 77, node_id: 'PRR_77', html_url: review.url, body, state: 'PENDING' };
    };
    t.fakeGithub.pendingReview = async () => ({ id: 77, node_id: 'PRR_77', html_url: review.url, body, state: 'PENDING' });
    t.fakeGithub.updatePendingReview = async (_ref, _id, next) => { bodies.push(next); body = next; };
    t.fakeGithub.editPendingComment = async (_ref, id, next) => { edits.push({ id, body: next }); commentBody = next; };
    t.fakeGithub.addPendingComment = async () => { throw new Error('must not add a duplicate'); };
    t.fakeGithub.reviewInlineComments = async () => [{ id: 901, path: 'src/a.ts', line: 2, body: commentBody }];
    await t.store.saveDraft(review.id, 'Summary');
    const draft = t.store.drafts(review.id)[0]!;
    expect(draft.ghId).toBe(901);
    expect(created).toHaveLength(1);
    expect(created[0]).not.toHaveProperty('event');
    expect(t.submitted).toHaveLength(0);
    t.store.updateDraft(review.id, draft.id, 'Updated comment');
    await t.store.saveDraft(review.id, 'Updated summary');
    expect(edits).toEqual([{ id: 901, body: 'Updated comment' }]);
    expect(bodies).toEqual(['Updated summary']);
    expect(t.make().drafts(review.id)[0]?.ghBody).toBe('Updated comment');
    body = 'Edited on GitHub';
    await expect(t.store.saveDraft(review.id, 'Local summary')).rejects.toThrow('changed on GitHub');
    expect(bodies).toHaveLength(1);
    await expect(t.store.removeDraft(review.id, draft.id)).rejects.toThrow('saved on GitHub');
    await expect(t.store.postComment(review.id, { draftId: draft.id, path: draft.path, line: draft.line, body: draft.body })).rejects.toThrow('pending GitHub review');
  });

  it('refuses stale drafts and keeps local edits when the GitHub save fails', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'Keep this comment' });
    t.setCompare([{ filename: 'src/a.ts', status: 'modified' }]);
    t.moveHead(NEW_SHA);
    await expect(t.store.saveDraft(review.id, 'Summary')).rejects.toThrow('new commits');
    expect(t.store.drafts(review.id)[0]?.body).toBe('Keep this comment');
    expect(t.store.get(review.id).pendingReview).toBeUndefined();
  });
});

// Generous on purpose, here and in the other unit tests that poll: a wait that succeeds returns at once, and a landing
// runs several suites on a busy machine.
const wait = async (probe: () => boolean, ms = 20_000) => {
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

describe('review workspaces', () => {
  const folder = { id: 'f-widgets', kind: 'folder', label: 'widgets', path: cwd } as unknown as Scope;

  it('reuses a matching folder workspace instead of adding a repo scope', async () => {
    const t = setup({ folderFor: { scope: folder, host: 'H.EXAMPLE', repo: 'Acme/Widgets' } });
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    expect(review.scopeId).toBe('f-widgets');
    expect(review.headRef).toBe('feature/PROJ-128282-widgets');
    expect(t.added).toEqual([]);
    const run = await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 1);
    expect(t.started[0]!.scopeId).toBe('f-widgets');
    write(reviewFolder(review.id, run.id), 'findings.json', { verdict: 'APPROVE', findings: [] });
    t.end('s1');
    await wait(() => t.store.get(review.id).runs[0]?.state === 'done');
  });

  it('still adds a repo scope when no folder workspace matches the pull request repository', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    expect(t.added).toEqual([{ kind: 'repo', host: 'h.example', repo: 'acme/widgets' }]);
    expect(review.scopeId).toBe('sc_1');
  });

  it('re-points an existing review on a duplicate repo scope at the folder workspace when the next run starts', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    expect(t.added).toHaveLength(1);
    t.setFolderFor({ scope: folder, host: 'h.example', repo: 'acme/widgets' });
    const run = await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 1);
    expect(t.store.get(review.id).scopeId).toBe('f-widgets');
    expect(t.started[0]!.scopeId).toBe('f-widgets');
    expect(t.added).toHaveLength(1);
    expect(t.make().get(review.id).scopeId).toBe('f-widgets');
    write(reviewFolder(review.id, run.id), 'findings.json', { verdict: 'APPROVE', findings: [] });
    t.end('s1');
    await wait(() => t.store.get(review.id).runs[0]?.state === 'done');
  });
});

describe('Jira key search', () => {
  it('parses a pasted Jira link or key and searches for the upper-cased key', async () => {
    const t = setup();
    const byLink = await t.store.addByJira(' https://jira.example.com/browse/proj-128282 ');
    expect(byLink).toEqual({ key: 'PROJ-128282', added: [], alreadyPresent: [], notes: [] });
    const byKey = await t.store.addByJira('proj-7');
    expect(byKey.key).toBe('PROJ-7');
    expect(t.jiraSearches).toEqual(['PROJ-128282', 'PROJ-7']);
    await expect(t.store.addByJira('not a jira key')).rejects.toThrow(/Jira issue link/);
    expect(t.jiraSearches).toHaveLength(2);
  });

  it('adds every found open pull request once and records the searched key on it', async () => {
    const t = setup();
    t.setJiraSearch({
      prs: [
        { host: 'h.example', repo: 'acme/widgets', number: 5 },
        { host: 'ghe.example', repo: 'ACME/api', number: 7 },
        { host: 'h.example', repo: 'acme/widgets', number: 5 },
      ],
      notes: ['broken.example: gh: HTTP 401'],
    });
    const result = await t.store.addByJira('https://jira.example.com/browse/PROJ-128282');
    expect(result.key).toBe('PROJ-128282');
    expect(result.notes).toEqual(['broken.example: gh: HTTP 401']);
    expect(result.added.map((review) => `${review.host}/${review.repo}#${review.number}`)).toEqual([
      'h.example/acme/widgets#5',
      'ghe.example/ACME/api#7',
    ]);
    expect(result.alreadyPresent).toEqual([]);
    for (const review of result.added) {
      expect(review.jiraKeys).toEqual(['PROJ-128282']);
      expect(review.title).toBe('Widgets');
      expect(review.headRef).toBe('feature/PROJ-128282-widgets');
    }
    expect(t.store.list()).toHaveLength(2);
    // Searching the same key again finds both already listed, with the key recorded once.
    const again = await t.store.addByJira('PROJ-128282');
    expect(again.added).toEqual([]);
    expect(again.alreadyPresent.map((review) => review.id).sort()).toEqual(result.added.map((review) => review.id).sort());
    expect(again.alreadyPresent.every((review) => review.jiraKeys?.length === 1)).toBe(true);
  });

  it('keeps a pull request added by link and records the searched key on it', async () => {
    const t = setup();
    const linked = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    expect(linked.jiraKeys).toBeUndefined();
    t.setJiraSearch({ prs: [{ host: 'h.example', repo: 'acme/widgets', number: 5 }], notes: [] });
    const result = await t.store.addByJira('PROJ-128282');
    expect(result.added).toEqual([]);
    expect(result.alreadyPresent.map((review) => review.id)).toEqual([linked.id]);
    expect(result.alreadyPresent[0]!.jiraKeys).toEqual(['PROJ-128282']);
    expect(t.store.list()).toHaveLength(1);
  });

  it('reports a pull request that cannot be read and still adds the others', async () => {
    const t = setup();
    const original = t.fakeGithub.prView;
    t.fakeGithub.prView = async (input) => {
      if (input.number === 9) throw new Error('gh failed');
      return original(input);
    };
    t.setJiraSearch({ prs: [{ host: 'h.example', repo: 'acme/widgets', number: 9 }, { host: 'h.example', repo: 'acme/widgets', number: 5 }], notes: [] });
    const result = await t.store.addByJira('PROJ-1');
    expect(result.added.map((review) => review.number)).toEqual([5]);
    expect(result.notes).toEqual(['h.example/acme/widgets#9: gh failed']);
  });

  it('skips a pull request that is no longer open when it is read', async () => {
    const t = setup();
    const original = t.fakeGithub.prView;
    t.fakeGithub.prView = async (input) => ({ ...(await original(input)), state: 'MERGED' });
    t.setJiraSearch({ prs: [{ host: 'h.example', repo: 'acme/widgets', number: 5 }], notes: [] });
    const result = await t.store.addByJira('PROJ-1');
    expect(result).toEqual({ key: 'PROJ-1', added: [], alreadyPresent: [], notes: [] });
    expect(t.store.list()).toHaveLength(0);
  });
});

describe('review runs', () => {
  it('adds a remote PR without a scope and rejects invalid or duplicate links', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    expect(review).toMatchObject({ host: 'h.example', repo: 'acme/widgets', number: 5 });
    await expect(t.store.add({ url: 'h.example:acme/widgets#6' })).rejects.toThrow(/pull request link/);
    await expect(t.store.add({ url: 'https://h.example/acme/widgets/pull/6garbage' })).rejects.toThrow(/pull request link/);
    await expect(t.store.add({ host: 'h.example', repo: '../widgets', number: 7 })).rejects.toThrow(/pull request link/);
    await expect(t.store.add({ host: 'h.example', repo: 'acme/widgets', number: 5 })).rejects.toThrow(/already in the list/);
    const selected = await t.store.add({ host: 'h.example', repo: 'acme/widgets', number: 6 });
    expect(selected.number).toBe(6);
  });

  it('refuses code-opening paths outside the checkout and commits outside the review history', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    await expect(t.store.openCode(review.id, 'vscode', '..\\outside.ts')).rejects.toThrow('relative reviewed file');
    await expect(t.store.openCode(review.id, 'vscode', path.join(cwd, 'a.ts'))).rejects.toThrow('relative reviewed file');
    await expect(t.store.openCode(review.id, 'vscode', 'a.ts', 0)).rejects.toThrow('positive file line');
    await expect(t.store.openCode(review.id, 'vscode', 'a.ts', 1, NEW_SHA)).rejects.toThrow('not in the review history');
    await expect(t.store.openCode(review.id, 'vscode', 'a.ts', 1, SHA)).rejects.not.toThrow('matching repository scope');
  });

  it('reports a missing findings file and the failed tool reason instead of a zero-finding success', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const run = await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 1);
    write(reviewFolder(review.id, run.id), 'review.md', '# Review\n\nVERDICT: REVISE\n');
    t.setFailure('s1', 'My Notes belongs to the user: no agent tool can write it.');
    t.end('s1');
    await wait(() => t.store.get(review.id).runs[0]?.state === 'error');
    const failed = t.store.get(review.id).runs[0]!;
    expect(failed.state).toBe('error');
    expect(failed.verdict).toBeNull();
    expect(failed.error).toContain('The reviewer did not write a valid findings.json.');
    expect(failed.error).toContain('My Notes belongs to the user: no agent tool can write it.');
    expect(failed.slots?.[0]?.state).toBe('error');
  });

  it('passes explicit review configuration to its reviewer and persists it in history', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const configuration: ReviewConfiguration = { backend: 'copilot', presetId: 'code-reviewer', model: 'copilot/test', thinking: 'high', contextTier: 'long_context' };
    const run = await t.store.start(review.id, 'single', undefined, configuration);
    await wait(() => t.started.length === 1);
    expect(t.started[0]?.configuration).toEqual(configuration);
    expect(t.store.get(review.id).runs[0]?.configuration).toEqual(configuration);
    await t.store.stop(review.id, run.id);
  });

  it('shows pending checks and preserves an approval when the reviewer later comments', () => {
    const details = reviewPrDetails({
      number: 5, title: 'Widgets', url: '', state: 'OPEN', isDraft: false,
      reviews: [{ author: { login: 'reviewer' }, state: 'APPROVED' }, { author: { login: 'reviewer' }, state: 'COMMENTED' }],
      statusCheckRollup: [{ name: 'Build', conclusion: '', status: 'IN_PROGRESS' }],
    });
    expect(details.reviewers).toEqual([{ login: 'reviewer', state: 'APPROVED', url: undefined }]);
    expect(details.checks[0]?.state).toBe('IN_PROGRESS');
  });

  it('counts each active approval once and does not count dismissed or superseded reviews', () => {
    const pr = { number: 5, title: 'Widgets', url: '', state: 'OPEN', isDraft: false };
    const review = (login: string, state: string) => ({ author: { login }, state });
    expect(toPullRequest({ ...pr, reviews: [
      review('Alex', 'APPROVED'), review('alex', 'APPROVED'), review('alex', 'COMMENTED'),
      review('Blair', 'APPROVED'), review('Blair', 'DISMISSED'), review('Blair', 'COMMENTED'),
      review('Casey', 'APPROVED'), review('Casey', 'CHANGES_REQUESTED'),
      review('Devon', 'CHANGES_REQUESTED'), review('Devon', 'APPROVED'), review('Devon', 'PENDING'),
    ] }).approvers).toEqual([{ login: 'alex' }, { login: 'Devon' }]);
    expect(toPullRequest({ ...pr, reviews: [] }).approvers).toEqual([]);
    expect(toPullRequest(pr).approvers).toBeUndefined();
  });
  it('a single review runs one reviewer with the pr-review skill and keeps its findings', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const run = await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 1);
    const [reviewer] = t.started;
    expect(reviewer!.presetId).toBe('code-reviewer');
    expect(reviewer!.skills).toEqual(['pr-review']);
    expect(reviewer!.prompt).toContain(SHA);
    write(reviewFolder(review.id, run.id), 'findings.json', { verdict: 'REVISE', findings: [{ id: 'B1', severity: 'blocker', file: 'src/a.ts', line: 2, problem: 'broken' }] });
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
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const configuration: ReviewConfiguration = { backend: 'copilot', model: 'copilot/test', thinking: 'high' };
    const complex = await t.store.start(review.id, 'complex', undefined, configuration);
    await wait(() => t.started.length === 2);
    const [a, b] = t.started;
    expect(a!.prompt).toContain('one of two reviewers');
    write(reviewFolder(review.id, complex.id, 'a'), 'findings.json', { verdict: 'APPROVE', findings: [] });
    t.end('s1');
    t.end('s2', 'error');
    await wait(() => t.started.length === 3);
    const judge = t.started[2]!;
    expect(t.started.map((session) => session.configuration)).toEqual([configuration, configuration, configuration]);
    expect(judge.prompt).toContain(reviewFolder(review.id, complex.id, 'a'));
    expect(judge.prompt).toContain('this reviewer failed');
    write(reviewFolder(review.id, complex.id, 'judge'), 'findings.json', { verdict: 'APPROVE', findings: [] });
    t.end('s3');
    await wait(() => t.store.get(review.id).runs[0]!.state === 'done');
    const run = t.store.get(review.id).runs[0]!;
    expect(run.judgeSessionId).toBe('s3');
    expect(run.slots?.map((slot) => slot.state)).toEqual(['done', 'error', 'done']);
  });

  it('a complex review can run each role on its own configuration, falling back to the shared one', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const configuration: ReviewConfiguration = {
      backend: 'copilot', presetId: 'code-reviewer', model: 'copilot/shared', thinking: 'high', contextTier: 'default',
      roles: {
        a: { model: 'copilot/fast', thinking: 'low' },
        judge: { presetId: 'judge', model: 'copilot/strong', thinking: 'max', contextTier: 'long_context' },
      },
    };
    const complex = await t.store.start(review.id, 'complex', undefined, configuration);
    await wait(() => t.started.length === 2);
    write(reviewFolder(review.id, complex.id, 'a'), 'findings.json', { verdict: 'APPROVE', findings: [] });
    write(reviewFolder(review.id, complex.id, 'b'), 'findings.json', { verdict: 'APPROVE', findings: [] });
    t.end('s1');
    t.end('s2');
    await wait(() => t.started.length === 3);
    expect(t.started.map((session) => session.configuration)).toEqual([
      { backend: 'copilot', presetId: 'code-reviewer', model: 'copilot/fast', thinking: 'low', contextTier: 'default' },
      { backend: 'copilot', presetId: 'code-reviewer', model: 'copilot/shared', thinking: 'high', contextTier: 'default' },
      { backend: 'copilot', presetId: 'judge', model: 'copilot/strong', thinking: 'max', contextTier: 'long_context' },
    ]);
    expect(t.store.get(review.id).runs[0]?.configuration).toEqual(configuration);
    await t.store.stop(review.id, complex.id);
  });

  it('a single review ignores per-role configuration', () => {
    const configuration: ReviewConfiguration = { backend: 'copilot', model: 'copilot/shared', roles: { judge: { model: 'copilot/strong' } } };
    expect(slotConfiguration(configuration, 'review')).toEqual({ backend: 'copilot', model: 'copilot/shared' });
    expect(slotConfiguration({ model: 'copilot/shared' }, 'judge')).toEqual({ model: 'copilot/shared' });
    expect(slotConfiguration(undefined, 'a')).toBeUndefined();
  });

  it('rejects a per-role configuration that is malformed or picks its own backend', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const bad = (roles: unknown) => t.store.start(review.id, 'complex', undefined, { roles } as ReviewConfiguration);
    await expect(bad({ boss: { model: 'x' } })).rejects.toMatchObject({ status: 400 });
    await expect(bad({ a: { backend: 'openrouter' } })).rejects.toMatchObject({ status: 400 });
    await expect(bad({ judge: { model: '  ' } })).rejects.toMatchObject({ status: 400 });
    await expect(bad({ b: { contextTier: 'huge' } })).rejects.toMatchObject({ status: 400 });
    await expect(bad([])).rejects.toMatchObject({ status: 400 });
    expect(t.started).toHaveLength(0);
  });

  it('stopping a run stops its sessions and ends it as stopped', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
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
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const run = await t.store.start(review.id, 'complex');
    await wait(() => t.started.length === 2);
    write(reviewFolder(review.id, run.id, 'a'), 'findings.json', { verdict: 'APPROVE', findings: [] });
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
    write(reviewFolder(review.id, run.id, 'judge'), 'findings.json', { verdict: 'APPROVE', findings: [] });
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
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const first = await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 1);
    write(reviewFolder(review.id, first.id), 'findings.json', { verdict: 'APPROVE', findings: [] });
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
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    await t.store.start(review.id, 'single');
    await expect(t.store.start(review.id, 'single')).rejects.toThrow(/already running/);
    expect(() => t.store.remove(review.id)).toThrow(/stop it first/);
  });
});

describe('submitting and the posted list', () => {
  it('posts inline comments on diff lines, the others in the review text, and keeps the posted list with links', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'inline one' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 40, body: 'outside the diff' });
    expect(() => t.store.addDraft(review.id, { path: 'src/a.ts', line: 1, body: '  ' })).toThrow(/empty/);
    const result = await t.store.submit(review.id, { event: 'REQUEST_CHANGES', body: 'Please look' });
    expect(result).toMatchObject({ inline: 1, inReviewText: 1 });
    const sent = t.submitted[0] as { submission: { event: string; commitId: string; body: string; comments: unknown[] } };
    expect(sent.submission.commitId).toBe(SHA);
    expect(sent.submission.comments).toEqual([{ path: 'src/a.ts', line: 2, startLine: null, body: 'inline one' }]);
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

  it('does not ask when the head moved without touching the file of a draft', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'old' });
    t.moveHead(NEW_SHA);
    // A push that did not touch the comment's file leaves its line where it was: nothing to confirm.
    expect(await t.store.headCheck(review.id)).toMatchObject({ headSha: NEW_SHA, stale: 0, from: null });
  });

  it('asks for confirmation when a push changed the file of a draft', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'old' });
    t.setCompare([{ filename: 'src/a.ts', status: 'modified' }]);
    t.moveHead(NEW_SHA);
    expect(await t.store.headCheck(review.id)).toMatchObject({ headSha: NEW_SHA, stale: 1, from: SHA });
    await expect(t.store.submit(review.id, { event: 'COMMENT' })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/new commits.*aaaaaaa → bbbbbbb/) });
    expect(t.submitted).toHaveLength(0);
    await t.store.submit(review.id, { event: 'COMMENT', force: true });
    expect(t.submitted).toHaveLength(1);
    expect(t.store.get(review.id).posted[0]!.sha).toBe(NEW_SHA);
  });
});

describe('reading order of the diff', () => {
  const diffOf = (file: string, body: string[], added = false) => ({
    path: file, added: body.length, removed: 0,
    patch: [`diff --git a/${file} b/${file}`, ...(added ? ['new file mode 100644'] : []), `--- a/${file}`, `+++ b/${file}`, `@@ -1,1 +1,${body.length} @@`, ...body.map((line) => `+${line}`)].join('\n'),
  });
  const pr = () => [
    diffOf('src/a.ts', ['export const c = 1;']),
    diffOf('src/b.ts', ['export const b = () => 2;'], true),
    diffOf('README.md', ['# Widgets'], true),
  ];

  it('attaches the order, reading only the changed code files that are not new at the head commit', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const asked: Array<{ sha: string; paths: readonly string[] }> = [];
    t.fakeGithub.prDiff = async () => pr();
    t.fakeGithub.filesAtCommit = async ({ sha, paths: wanted }) => {
      asked.push({ sha, paths: wanted });
      return new Map([['src/a.ts', "import { b } from './b';\nexport const a = b;\n"]]);
    };
    const files = await t.store.diff(review.id);
    expect(asked).toEqual([{ sha: SHA, paths: ['src/a.ts'] }]);
    expect(files.map((file) => [file.path, file.order?.layer, file.order?.rank])).toEqual([['src/a.ts', 1, 1], ['src/b.ts', 2, 2], ['README.md', 0, 0]]);
  });

  it('answers in path order when the head files are slow, then has the order on the next load', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    let reads = 0;
    t.fakeGithub.prDiff = async () => pr();
    t.fakeGithub.filesAtCommit = async () => {
      reads += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      return new Map();
    };
    expect((await t.store.diff(review.id)).some((file) => file.order)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await t.store.diff(review.id)).every((file) => file.order)).toBe(true);
    expect(reads).toBe(1);
  });
});

describe('triage and reading progress', () => {
  const finished = async (t: ReturnType<typeof setup>) => {
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const run = await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 1);
    write(reviewFolder(review.id, run.id), 'findings.json', {
      verdict: 'REVISE', summary: 'Renames b. Not safe yet.',
      findings: [{ id: 'B1', severity: 'major', file: 'src/a.ts', line: 2, title: 'b is reassigned', problem: 'The value of b changes.' }],
    });
    t.end('s1');
    await wait(() => t.store.get(review.id).runs[0]?.state === 'done');
    return { review, run };
  };

  it('keeps the summary and the short titles of a run', async () => {
    const t = setup();
    const { review } = await finished(t);
    expect(t.store.get(review.id).runs[0]).toMatchObject({ summary: 'Renames b. Not safe yet.', findings: [{ id: 'B1', title: 'b is reassigned' }] });
  });

  it('sets a finding aside, tells the next review about it, and forgets it with its run', async () => {
    const t = setup();
    const { review, run } = await finished(t);
    expect(() => t.store.setDismissed(review.id, { runId: run.id, findingId: 'nope', dismissed: true })).toThrow('no such finding');
    t.store.setDismissed(review.id, { runId: run.id, findingId: 'B1', dismissed: true });
    await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 2);
    expect(t.started[0]!.prompt).not.toContain('decided not to raise');
    expect(t.started[1]!.prompt).toContain('decided not to raise them');
    expect(t.started[1]!.prompt).toContain('src/a.ts:2: The value of b changes.');
    t.store.setDismissed(review.id, { runId: run.id, findingId: 'B1', dismissed: false });
    expect(t.store.get(review.id).dismissed).toEqual({});
    t.store.setDismissed(review.id, { runId: run.id, findingId: 'B1', dismissed: true });
    t.store.discard(review.id, run.id);
    expect(t.store.get(review.id).dismissed).toEqual({});
  });

  it('remembers which files were viewed, and at which patch', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.setViewed(review.id, { path: 'src/a.ts', mark: 'm1' });
    expect(t.make().get(review.id).viewed).toEqual({ 'src/a.ts': 'm1' });
    t.store.setViewed(review.id, { path: 'src/a.ts', mark: null });
    expect(t.store.get(review.id).viewed).toEqual({});
  });

  it('starts a discussion with the question and what the pull request is', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    await expect(t.store.chat(review.id, { message: ' ' })).rejects.toThrow('Write a question');
    const { sessionId } = await t.store.chat(review.id, { message: 'What does this change?' });
    expect(t.started.at(-1)!.prompt).toMatch(/^What does this change\?[\s\S]*pull request #5 in h\.example\/acme\/widgets/);
    expect(t.store.get(review.id).chatSessionId).toBe(sessionId);
  });
});

describe('addressed checks', () => {
  it('groups GitHub comments into threads, flags outdated ones and links them to posted comments', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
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
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'inline one' });
    await t.store.submit(review.id, { event: 'COMMENT' });
    const postedId = t.store.get(review.id).posted[0]!.id;
    t.store.mark(review.id, { postedId, status: 'addressed' });
    expect(t.store.get(review.id).posted[0]!.addressed).toMatchObject({ status: 'addressed', manual: true });
    // A thread id that is a posted comment's GitHub id marks that comment.
    t.store.mark(review.id, { threadId: 901, status: 'not-addressed' });
    expect(t.store.get(review.id).posted[0]!.addressed?.status).toBe('not-addressed');
    t.store.mark(review.id, { threadId: 950, status: 'not-addressed' });
    expect(t.store.get(review.id).threadStatus['950']?.status).toBe('not-addressed');
    t.store.mark(review.id, { threadId: 950, status: null });
    expect(t.store.get(review.id).threadStatus['950']).toBeUndefined();
    expect(() => t.store.mark(review.id, { postedId, status: 'nope' as never })).toThrow(/Invalid status/);
    expect(() => t.store.mark(review.id, { postedId, status: 'partial' as never })).toThrow(/Invalid status/);
    expect(() => t.store.mark(review.id, { postedId: 'missing', status: 'addressed' })).toThrow(/no such comment/);
  });

  it('keeps a mark for a pull request with no stored review and moves it into the review when it is added', async () => {
    const t = setup();
    t.store.markPullRequestComment({ host: 'H.EXAMPLE', repo: 'Acme/Widgets', number: 5, id: 'T_open', commentId: 101, status: 'addressed' });
    expect(t.store.addressedMarks('h.example', 'acme/widgets', 5)['101']).toMatchObject({ status: 'addressed', manual: true, evidence: 'Marked by you' });
    expect(t.store.list()).toEqual([]);
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    expect(t.store.get(review.id).threadStatus['101']?.status).toBe('addressed');
    expect(t.store.addressedMarks('h.example', 'acme/widgets', 5)['101']?.status).toBe('addressed');
    // Once the review exists, later marks and clears go through its own threadStatus.
    t.store.markPullRequestComment({ host: 'h.example', repo: 'acme/widgets', number: 5, id: 'T_open', commentId: 101, status: 'not-addressed' });
    expect(t.store.get(review.id).threadStatus['101']?.status).toBe('not-addressed');
    t.store.markPullRequestComment({ host: 'h.example', repo: 'acme/widgets', number: 5, id: 'T_open', commentId: 101, status: null });
    expect(t.store.get(review.id).threadStatus['101']).toBeUndefined();
    t.store.markPullRequestComment({ host: 'h.example', repo: 'acme/widgets', number: 5, id: 'T_open', commentId: 101, status: 'addressed' });
    t.store.markPullRequestComment({ host: 'h.example', repo: 'acme/widgets', number: 5, id: 'T_open', commentId: 101, status: null });
    expect(t.store.get(review.id).threadStatus['101']).toBeUndefined();
    expect(() => t.store.markPullRequestComment({ host: 'h.example', repo: 'acme/widgets', number: 5, id: 'T_open', commentId: 101, status: 'partial' as never })).toThrow(/Invalid status/);
    expect(() => t.store.markPullRequestComment({ host: 'h.example', repo: 'acme/widgets', number: 5, id: '', commentId: null, status: 'addressed' })).toThrow(/no such comment/);
  });

  it('a check session records what it decided for each posted comment and thread', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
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
    await expect(t.store.checkAddressed(review.id)).rejects.toThrow(/already running/);
    write(path.join(paths.reviews(), review.id, 'checks', check.id), 'addressed.json', {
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
    expect(after.threadStatus['950']?.status).toBe('not-addressed');
  });

  it('a check that was running when the engine stopped is interrupted', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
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
    expect(readFindings(md)).toEqual({ findings: [], summary: null, verdict: 'APPROVE_WITH_CHANGES' });
  });

  it('the prompts tell reviewers to leave the code alone and send the judge to both folders', () => {
    const review = { id: 'r', number: 5, host: 'h.example', repo: 'acme/widgets', title: 'T', url: '', createdAt: '', runs: [] };
    const a = reviewerPrompt(review, { headSha: SHA }, '/out/a', 'a');
    expect(a).toMatch(/Do not change a file of the repository/);
    expect(a).toMatch(/pr-review skill/);
    expect(a).toContain('/out/a');
    expect(a).toContain(path.join('/out/a', 'pr.diff'));
    expect(a).toContain('never TEMP, /tmp, or the repository');
    expect(reviewerPrompt(review, { headSha: SHA }, '/out', 'review')).not.toMatch(/one of two reviewers/);
    const judge = judgePrompt(review, { headSha: SHA }, [{ label: 'Reviewer A', dir: '/out/a', failed: false }, { label: 'Reviewer B', dir: '/out/b', failed: true }], '/out/j');
    expect(judge).toContain('/out/a');
    expect(judge).toContain(path.join('/out/j', 'pr.diff'));
    expect(judge).toMatch(/\/out\/b \(this reviewer failed/);
    expect(addressedPrompt(review, SHA, [{ id: 'c1', path: 'src/a.ts', line: 2, body: 'hm', sha: SHA }], '/out/c')).toMatch(/addressed\.json/);
  });

  it('asks a single reviewer and the judge to print the full review, while deep reviewers and re-reviews print less', () => {
    const review = { id: 'r', number: 5, host: 'h.example', repo: 'acme/widgets', title: 'T', url: '', createdAt: '', runs: [] };
    const single = reviewerPrompt(review, { headSha: SHA }, '/out', 'review');
    expect(single).toMatch(/COMPLETE text of review\.md/);
    expect(single).toMatch(/not a summary/);
    expect(single).not.toMatch(/short summary/);
    for (const slot of ['a', 'b'] as const) {
      const deep = reviewerPrompt(review, { headSha: SHA }, `/out/${slot}`, slot);
      expect(deep).toMatch(/Reply with a short summary/);
      expect(deep).not.toMatch(/COMPLETE text of review\.md/);
    }
    const judge = judgePrompt(review, { headSha: SHA }, [
      { label: 'Reviewer A', dir: '/out/a', failed: false },
      { label: 'Reviewer B', dir: '/out/b', failed: false },
    ], '/out/j');
    expect(judge).toMatch(/COMPLETE text of review\.md/);
    expect(judge).toMatch(/not a summary/);
    const focus = reviewerPrompt(review, { headSha: SHA }, '/out', 'review', [{ kind: 'finding', id: 'B1', path: 'src/a.ts', line: 2, sha: SHA, text: 'still wrong' }]);
    expect(focus).toMatch(/reply with the updated findings and the resolved list in full/);
    expect(focus).toMatch(/exactly as you wrote them to findings\.json/);
    expect(focus).not.toMatch(/COMPLETE text of review\.md/);
  });

  it('a thread without a posted comment takes its stored status', () => {
    const threads = buildThreads([{ id: 1, path: 'a', line: 3, body: 'x', user: { login: 'me' } }], { posted: [], threadStatus: { 1: { status: 'not-addressed', evidence: '', at: '' } } }, 'me');
    expect(threads[0]).toMatchObject({ mine: true, addressed: { status: 'not-addressed' } });
  });

  it('carries the display name of the author and repliers, and keeps the login for matching', () => {
    const comments = [
      { id: 1, path: 'a', line: 3, body: 'x', user: { login: 'u1234ab' } },
      { id: 2, path: 'a', line: 3, body: 'y', in_reply_to_id: 1, user: { login: 'me' } },
      { id: 3, path: 'a', line: 4, body: 'z', user: { login: 'zzz' } },
    ];
    const threads = buildThreads(comments, { posted: [], threadStatus: {} }, 'u1234ab', new Map([['u1234ab', 'Ada-Lovelace']]));
    expect(threads[0]).toMatchObject({ author: 'u1234ab', authorName: 'Ada-Lovelace', mine: true });
    expect(threads[0]!.replies[0]).toMatchObject({ author: 'me', authorName: null });
    expect(threads[1]).toMatchObject({ author: 'zzz', authorName: null });
  });
});

describe('what a push does to findings and comments', () => {
  // A push that edited old lines 2-3 of src/a.ts (the lines a comment at line 2 points at) and nothing else.
  const EDIT = '@@ -2,2 +2,3 @@\n-const b = 2;\n+const b = 4;\n+const d = 5;\n const c = 1;';
  const files = [
    { filename: 'src/a.ts', status: 'modified', patch: EDIT },
    { filename: 'src/gone.ts', status: 'removed', patch: '@@ -1 +0,0 @@\n-x' },
    { filename: 'src/new-name.ts', status: 'renamed', previous_filename: 'src/old-name.ts' },
  ];

  it('marks a line the push edited invalidated, other lines of a changed file shifted, and untouched files current', () => {
    expect(changedRanges(EDIT)).toEqual([[2, 3]]);
    expect(itemFreshness(files, 'src/a.ts', 2, null)).toBe('invalidated');
    expect(itemFreshness(files, 'src/a.ts', 9, null)).toBe('shifted');
    // A range is invalidated when any of its lines was edited.
    expect(itemFreshness(files, 'src/a.ts', 5, 3)).toBe('invalidated');
    expect(itemFreshness(files, 'src/other.ts', 2, null)).toBe('current');
    expect(itemFreshness(files, 'src/gone.ts', 1, null)).toBe('invalidated');
    expect(itemFreshness(files, 'src/old-name.ts', 1, null)).toBe('invalidated');
    // No patch to read (binary, too large): the line may be anywhere.
    expect(itemFreshness([{ filename: 'src/big.ts', status: 'modified' }], 'src/big.ts', 4, null)).toBe('shifted');
  });

  it('a pure insertion moves the lines below it but invalidates none', () => {
    expect(changedRanges('@@ -4,0 +5,2 @@\n+a\n+b')).toEqual([]);
    expect(itemFreshness([{ filename: 'f.ts', status: 'modified', patch: '@@ -4,0 +5,2 @@\n+a\n+b' }], 'f.ts', 8, null)).toBe('shifted');
  });

  it('polls the head and flags the findings, drafts and posted comments the push touched', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const run = await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 1);
    write(reviewFolder(review.id, run.id), 'findings.json', { verdict: 'REVISE', findings: [
      { id: 'B1', severity: 'major', file: 'src/a.ts', line: 2, problem: 'edited later' },
      { id: 'B2', severity: 'minor', file: 'src/b.ts', line: 7, problem: 'untouched file' },
    ] });
    t.end('s1');
    await wait(() => t.store.get(review.id).runs[0]!.state === 'done');
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 3, body: 'draft on an edited line' });

    const before = await t.store.freshness(review.id);
    expect(before).toMatchObject({ headSha: SHA, reviewedSha: SHA, moved: false, findings: {}, drafts: {}, posted: {} });
    expect(t.compared).toHaveLength(0);

    t.moveHead(NEW_SHA);
    t.setCompare([{ filename: 'src/a.ts', status: 'modified', patch: EDIT }]);
    const after = await t.store.freshness(review.id);
    expect(after).toMatchObject({ headSha: NEW_SHA, reviewedSha: SHA, moved: true, changedFiles: ['src/a.ts'] });
    expect(after.findings).toEqual({ [`${run.id}:B1`]: 'invalidated' });
    expect(Object.values(after.drafts)).toEqual(['invalidated']);
    expect(t.compared).toEqual([{ host: 'h.example', repo: 'acme/widgets', base: SHA, head: NEW_SHA }]);
    // The comparison of two commits never changes: the next poll does not ask again.
    await t.store.freshness(review.id);
    expect(t.compared).toHaveLength(1);
  });

  it('when the old commit cannot be compared it says so and marks the items as possibly moved', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'old' });
    t.moveHead(NEW_SHA);
    t.failCompare();
    const result = await t.store.freshness(review.id);
    expect(result.error).toMatch(/Could not compare aaaaaaa: 404/);
    expect(Object.values(result.drafts)).toEqual(['shifted']);
  });
});

describe('posting one comment', () => {
  it('posts an inline comment on a diff line in the user\'s name, as a range when asked, and records it', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const posted = await t.store.postComment(review.id, { path: 'src/a.ts', line: 3, startLine: 2, body: 'Use this:\n\n```suggestion\nx\n```', findingId: 'B1' });
    expect(t.singles).toEqual([{ host: 'h.example', repo: 'acme/widgets', number: 5, comment: { path: 'src/a.ts', line: 3, startLine: 2, body: 'Use this:\n\n```suggestion\nx\n```', commitId: SHA } }]);
    expect(posted).toMatchObject({ path: 'src/a.ts', line: 3, startLine: 2, ghId: 501, sha: SHA, findingId: 'B1' });
    expect(posted.inReviewText).toBeUndefined();
    expect(posted.url).toContain('discussion_r501');
    expect(t.store.get(review.id).posted).toHaveLength(1);
    // The same finding at the same place is not posted twice.
    await expect(t.store.postComment(review.id, { path: 'src/a.ts', line: 3, startLine: 2, body: 'again', findingId: 'B1' })).rejects.toMatchObject({ status: 409 });
  });

  it('a line outside the diff becomes a general comment that names the place', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const posted = await t.store.postComment(review.id, { path: 'src/a.ts', line: 40, body: 'far away' });
    expect(t.singles).toHaveLength(0);
    expect(t.general[0]!.body).toBe('**src/a.ts:40**\n\nfar away');
    expect(posted).toMatchObject({ ghId: null, inReviewText: true });
    expect(posted.url).toContain('issuecomment');
  });

  it('a range that reaches across a gap between hunks is not an inline comment', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    await t.store.postComment(review.id, { path: 'src/a.ts', line: 22, startLine: 4, body: 'range over a gap' });
    expect(t.singles).toHaveLength(0);
    expect(t.general).toHaveLength(1);
  });

  it('refuses a comment written on an older commit unless forced, and a draft is used up by posting it', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'old' });
    const draft = t.store.drafts(review.id)[0]!;
    t.moveHead(NEW_SHA);
    await expect(t.store.postComment(review.id, { path: draft.path, line: draft.line, body: draft.body, draftId: draft.id }))
      .rejects.toMatchObject({ status: 409, message: expect.stringMatching(/aaaaaaa → bbbbbbb/) });
    expect(t.singles).toHaveLength(0);
    await t.store.postComment(review.id, { path: draft.path, line: draft.line, body: draft.body, draftId: draft.id, force: true });
    expect(t.singles[0]!.comment.commitId).toBe(NEW_SHA);
    expect(t.store.drafts(review.id)).toHaveLength(0);
  });

  it('refuses an empty comment, a file without a line and a draft that is not there', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    await expect(t.store.postComment(review.id, { path: 'src/a.ts', line: 2, body: ' ' })).rejects.toThrow(/empty/);
    await expect(t.store.postComment(review.id, { path: 'src/a.ts', line: 0, body: 'x' })).rejects.toThrow(/needs a line/);
    await expect(t.store.postComment(review.id, { path: 'src/a.ts', line: 2, body: 'x', draftId: 'nope' })).rejects.toMatchObject({ status: 404 });
  });

  it('a multi-line draft is submitted as a range when both ends are in the diff', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 3, startLine: 2, body: 'range' });
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 3, startLine: 15, body: 'start after end is ignored' });
    await t.store.submit(review.id, { event: 'COMMENT' });
    const sent = t.submitted[0] as { submission: { comments: Array<{ startLine: number | null }> } };
    expect(sent.submission.comments.map((comment) => comment.startLine)).toEqual([2, null]);
  });
});

describe('targeted re-review and richer findings', () => {
  const finding = { id: 'B1', severity: 'major', file: 'src/a.ts', startLine: 2, line: 3, problem: 'Wrong', fix: 'Do this', suggestion: 'const b = 4;', related: [
    { file: 'src/b.ts', startLine: 7, endLine: 9, label: 'the caller', code: 'f(a);' },
    { file: 'src/c.ts', code: '   ' },
  ] };

  it('reads the suggestion, its range and the related code, and accepts the older code field', () => {
    const dir = path.join(root, 'rich');
    write(dir, 'findings.json', { findings: [finding, { id: 'B2', file: 'x', line: 5, startLine: 9, problem: 'p', code: 'old name' }] });
    const [first, second] = readFindings(dir).findings;
    expect(first).toMatchObject({ startLine: 2, line: 3, suggestion: 'const b = 4;' });
    expect(first!.related).toEqual([{ file: 'src/b.ts', startLine: 7, endLine: 9, label: 'the caller', code: 'f(a);' }]);
    expect(second).toMatchObject({ suggestion: 'old name' });
    expect(second).not.toHaveProperty('startLine');
  });

  it('asks the reviewer for the exact replacement code and related blocks', () => {
    const review = { id: 'r', number: 5, host: 'h.example', repo: 'acme/widgets', title: 'T', url: '', createdAt: '', runs: [] };
    const prompt = reviewerPrompt(review, { headSha: SHA }, '/out', 'review');
    expect(prompt).toMatch(/"suggestion"/);
    expect(prompt).toMatch(/"related"/);
    expect(prompt).toMatch(/exact text that replaces those lines/);
  });

  it('re-reviews only the picked findings and comments at the current head and keeps what no longer applies', async () => {
    const t = setup();
    const review = await t.store.add({ url: 'https://h.example/acme/widgets/pull/5' });
    const first = await t.store.start(review.id, 'single');
    await wait(() => t.started.length === 1);
    write(reviewFolder(review.id, first.id), 'findings.json', { verdict: 'REVISE', findings: [
      { id: 'B1', severity: 'major', file: 'src/a.ts', line: 2, problem: 'first' },
      { id: 'B2', severity: 'minor', file: 'src/a.ts', line: 3, problem: 'second' },
    ] });
    t.end('s1');
    await wait(() => t.store.get(review.id).runs[0]!.state === 'done');
    t.store.addDraft(review.id, { path: 'src/a.ts', line: 2, body: 'a draft' });
    const draftId = t.store.drafts(review.id)[0]!.id;

    await expect(t.store.start(review.id, 'complex', { findings: [{ id: 'nope' }] })).rejects.toMatchObject({ status: 404 });
    await expect(t.store.start(review.id, 'single', {})).rejects.toThrow(/at least one/);

    t.moveHead(NEW_SHA);
    const run = await t.store.start(review.id, 'complex', { findings: [{ id: 'B1', runId: first.id }], drafts: [draftId] });
    // A targeted re-review is always one reviewer, on the head as it is now.
    expect(run).toMatchObject({ kind: 'single', headSha: NEW_SHA });
    expect(run.focus!.map((item) => [item.kind, item.id])).toEqual([['finding', 'B1'], ['draft', draftId]]);
    await wait(() => t.started.length === 2);
    const prompt = t.started[1]!.prompt;
    expect(prompt).toMatch(/TARGETED re-review/);
    expect(prompt).toContain('first');
    expect(prompt).toContain('a draft');
    expect(prompt).not.toContain('second');
    expect(prompt).toMatch(/resolved/);
    write(reviewFolder(review.id, run.id), 'findings.json', { verdict: 'REVISE', findings: [{ id: 'B1', severity: 'major', file: 'src/a.ts', line: 4, problem: 'still there' }],
      resolved: [{ id: draftId, reason: 'fixed at src/a.ts:2' }] });
    t.end('s2');
    await wait(() => t.store.get(review.id).runs[0]!.state === 'done');
    const done = t.store.get(review.id).runs[0]!;
    expect(done.findings).toHaveLength(1);
    expect(done.resolved).toEqual([{ id: draftId, reason: 'fixed at src/a.ts:2' }]);
  });
});

describe('review prompts ask for Markdown', () => {
  it('tells reviewers and the judge how to format finding prose', () => {
    const review = { number: 7, host: 'github.com', repo: 'o/r', title: 'T' } as Parameters<typeof reviewerPrompt>[0];
    const reviewer = reviewerPrompt(review, { headSha: 'abc' }, '/out', 'review');
    const judge = judgePrompt(review, { headSha: 'abc' }, [], '/out/j');
    for (const prompt of [reviewer, judge]) {
      expect(prompt).toMatch(/GitHub-flavoured Markdown/);
      expect(prompt).toMatch(/`inline code`/);
      expect(prompt).toMatch(/fenced block with a language tag/);
    }
  });
});
