import fs from 'node:fs';
import path from 'node:path';
import type {
  AddressedCheck,
  AddressedStatus,
  AddressedVerdict,
  DiffFile,
  Finding,
  PostedReviewComment,
  Review,
  ReviewCommentDraft,
  ReviewRun,
  ReviewRunSlot,
  ReviewThread,
  Scope,
  SessionState,
} from '@howlness/protocol';
import { paths, shortId } from './paths.js';
import { readJson, writeJson } from './store.js';
import type { ScopeStore } from './scopes.js';
import type { SessionHost } from './sessions.js';
import * as github from './github.js';

interface StoredReview extends Review {
  scopeId: string;
  posted: PostedReviewComment[];
  submissions: NonNullable<Review['submissions']>;
  checks: AddressedCheck[];
  threadStatus: Record<string, AddressedVerdict>;
}

interface ReviewsFile {
  reviews: StoredReview[];
  drafts: ReviewCommentDraft[];
}

/** What the review store needs from GitHub; tests give it a fake so nothing reaches GitHub. */
export type ReviewGithub = Pick<typeof github,
  'prView' | 'prDiff' | 'prReviewComments' | 'reviewInlineComments' | 'submitReview' | 'replyToComment' | 'viewerLogin'>;

/** What the review store needs from the session host. */
export interface ReviewSessionPort {
  start(input: {
    scope: Scope;
    cwd: string;
    title: string;
    prompt: string;
    presetId: string;
    reviewId: string;
    skills: string[];
    writableDirs: string[];
  }): Promise<string>;
  /** Sends a follow-up prompt to an existing session (resuming an interrupted run). */
  resume(sessionId: string, prompt: string): Promise<void>;
  state(sessionId: string): SessionState | null;
  stop(sessionId: string): Promise<void>;
}

export function reviewSessionPort(sessions: SessionHost): ReviewSessionPort {
  return {
    async start(input) {
      const created = await sessions.create({ ...input, kind: 'review' });
      return created.record.id;
    },
    async resume(sessionId, prompt) {
      await sessions.message(sessionId, prompt, [], { mode: 'now', from: 'review' });
    },
    state(sessionId) {
      const record = sessions.record(sessionId);
      return record ? sessions.summary(record).state : null;
    },
    stop: (sessionId) => sessions.abort(sessionId),
  };
}

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const MAX_RUNS = 10;
const MAX_CHECKS = 10;
const MAX_POSTED = 300;
const MAX_SUBMISSIONS = 20;
const ADDRESSED: AddressedStatus[] = ['addressed', 'partial', 'not-addressed', 'unclear'];
const ACTIVE_RUN = new Set<ReviewRun['state']>(['queued', 'running']);
const now = () => new Date().toISOString();
const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : 'unknown');

export class ReviewStore {
  #scopes: Pick<ScopeStore, 'get' | 'ensureCwd'>;
  #sessions: ReviewSessionPort;
  #github: ReviewGithub;
  #pollMs: number;
  #data: ReviewsFile;
  /** Runs this process is executing; `stop` asks the loop to end. */
  #active = new Map<string, { stop: boolean }>();
  /** Set on shutdown: loops let go without writing, so the next start sees the runs as interrupted. */
  #closed = false;

  constructor(
    scopes: Pick<ScopeStore, 'get' | 'ensureCwd'>,
    sessions: ReviewSessionPort,
    options: { github?: ReviewGithub; pollMs?: number } = {},
  ) {
    this.#scopes = scopes;
    this.#sessions = sessions;
    this.#github = options.github ?? github;
    this.#pollMs = options.pollMs ?? 1000;
    this.#data = readJson<ReviewsFile>(paths.reviewsIndex(), { reviews: [], drafts: [] });
    for (const review of this.#data.reviews) normalize(review);
    this.#interruptStale();
  }

  #save(): void {
    if (this.#closed) return;
    writeJson(paths.reviewsIndex(), this.#data);
  }

  /**
   * A run (or addressed check) that was going when the engine stopped has no
   * loop driving it any more: mark it interrupted so it can be resumed or discarded.
   */
  #interruptStale(): void {
    let changed = false;
    for (const review of this.#data.reviews) {
      for (const run of review.runs) {
        if (!ACTIVE_RUN.has(run.state)) continue;
        run.state = 'interrupted';
        run.finishedAt = now();
        for (const slot of run.slots ?? []) if (slot.state === 'running') slot.state = 'stopped';
        changed = true;
      }
      for (const check of review.checks) {
        if (check.state !== 'running') continue;
        check.state = 'interrupted';
        check.finishedAt = now();
        changed = true;
      }
    }
    if (changed) this.#save();
  }

  /** Detaches every running loop (engine shutdown). Their runs stay running on disk and read as interrupted next time. */
  close(): void {
    this.#closed = true;
  }

  list(): Review[] {
    return this.#data.reviews;
  }

  get(id: string): StoredReview {
    const review = this.#data.reviews.find((item) => item.id === id);
    if (!review) throw fail('review not found', 404);
    return review;
  }

  async add(input: { scopeId: string; url?: string; host?: string; repo?: string; number?: number }): Promise<Review> {
    const scope = this.#scopes.get(input.scopeId);
    if (!scope) throw fail('scope not found', 404);
    const ref = input.url ? github.parsePrReference(input.url) : null;
    const host = ref?.host ?? input.host ?? scope.host ?? '';
    const repo = ref?.repo ?? input.repo ?? scope.repo ?? '';
    const number = ref?.number ?? input.number ?? 0;
    if (!host || !repo || !number) throw fail('Give a pull request link like https://host/owner/name/pull/12');
    if (this.#data.reviews.some((item) => item.host === host && item.repo === repo && item.number === number)) {
      throw fail('That pull request is already in the list', 409);
    }
    const pr = await this.#github.prView({ host, repo, number }).catch(() => null);
    const review: StoredReview = normalize({
      id: shortId('rev'),
      scopeId: input.scopeId,
      host,
      repo,
      number,
      title: pr?.title ?? `${repo}#${number}`,
      url: pr?.url ?? `https://${host}/${repo}/pull/${number}`,
      headSha: pr?.headRefOid ?? null,
      createdAt: now(),
      runs: [],
    } as Review & { scopeId: string });
    this.#data.reviews.unshift(review);
    this.#save();
    return review;
  }

  remove(id: string): void {
    const review = this.get(id);
    if (review.runs.some((run) => ACTIVE_RUN.has(run.state))) throw fail('A review of this pull request is running: stop it first', 409);
    this.#data.reviews = this.#data.reviews.filter((item) => item.id !== id);
    this.#data.drafts = this.#data.drafts.filter((draft) => draft.reviewId !== id);
    fs.rmSync(path.join(paths.reviews(), id), { recursive: true, force: true });
    this.#save();
  }

  async diff(id: string): Promise<DiffFile[]> {
    const review = this.get(id);
    return this.#github.prDiff(ref(review));
  }

  async comments(id: string) {
    const review = this.get(id);
    return this.#github.prReviewComments(ref(review));
  }

  // ---------- runs ----------

  async start(id: string, kind: 'single' | 'complex'): Promise<ReviewRun> {
    const review = this.get(id);
    if (kind !== 'single' && kind !== 'complex') throw fail('The kind of review must be "single" or "complex"');
    const scope = this.#scopes.get(review.scopeId);
    if (!scope) throw fail('scope not found', 404);
    if (review.runs.some((run) => ACTIVE_RUN.has(run.state))) throw fail('A review of this pull request is already running', 409);
    // Review the head as it is now; a pull request that cannot be read keeps the last known head.
    const pr = await this.#github.prView(ref(review)).catch(() => null);
    if (pr?.headRefOid) review.headSha = pr.headRefOid;
    if (pr?.title) review.title = pr.title;
    const run: ReviewRun = {
      id: shortId('rv'),
      reviewId: id,
      kind,
      state: 'queued',
      createdAt: now(),
      finishedAt: null,
      headSha: review.headSha ?? null,
      sessionIds: [],
      slots: slotsFor(kind),
      judgeSessionId: null,
      findings: [],
      verdict: null,
      error: null,
    };
    review.runs.unshift(run);
    this.#trimRuns(review);
    this.#save();
    this.#drive(review, run);
    return run;
  }

  /** Continues an interrupted run: finished slots are kept, the others go on in their session (or a new one). */
  resume(id: string, runId: string): ReviewRun {
    const review = this.get(id);
    const run = this.#run(review, runId);
    if (run.state !== 'interrupted') throw fail('Only an interrupted run can be resumed', 409);
    if (review.runs.some((item) => ACTIVE_RUN.has(item.state))) throw fail('A review of this pull request is already running', 409);
    run.state = 'queued';
    run.finishedAt = null;
    run.error = null;
    this.#save();
    this.#drive(review, run, true);
    return run;
  }

  /** Stops a running review: its sessions are stopped and the run ends as stopped. */
  async stop(id: string, runId: string): Promise<ReviewRun> {
    const review = this.get(id);
    const run = this.#run(review, runId);
    if (!ACTIVE_RUN.has(run.state)) return run;
    const control = this.#active.get(run.id);
    if (control) control.stop = true;
    const live = (run.slots ?? []).filter((slot) => slot.state === 'running' && slot.sessionId);
    await Promise.all(live.map((slot) => this.#sessions.stop(slot.sessionId!).catch(() => undefined)));
    if (!control) {
      // No loop is driving it (it was only queued): end it here.
      this.#finish(run, 'stopped');
    }
    return run;
  }

  /** Removes a finished, stopped, failed or interrupted run and its files. */
  discard(id: string, runId: string): void {
    const review = this.get(id);
    const run = this.#run(review, runId);
    if (ACTIVE_RUN.has(run.state)) throw fail('Stop the run before discarding it', 409);
    review.runs = review.runs.filter((item) => item.id !== runId);
    fs.rmSync(runDir(review.id, run.id), { recursive: true, force: true });
    this.#save();
  }

  #run(review: StoredReview, runId: string): ReviewRun {
    const run = review.runs.find((item) => item.id === runId);
    if (!run) throw fail('There is no such review run', 404);
    return run;
  }

  /** Keeps the newest runs, and always the newest completed one, so a rerun never loses the last review. */
  #trimRuns(review: StoredReview): void {
    if (review.runs.length <= MAX_RUNS) return;
    const lastDone = review.runs.find((run) => run.state === 'done');
    const keep = new Set(review.runs.slice(0, MAX_RUNS).map((run) => run.id));
    if (lastDone && !keep.has(lastDone.id)) {
      const newest = review.runs.slice(0, MAX_RUNS - 1).map((run) => run.id);
      keep.clear();
      for (const runId of [...newest, lastDone.id]) keep.add(runId);
    }
    for (const run of review.runs.filter((item) => !keep.has(item.id))) {
      fs.rmSync(runDir(review.id, run.id), { recursive: true, force: true });
    }
    review.runs = review.runs.filter((run) => keep.has(run.id));
  }

  #drive(review: StoredReview, run: ReviewRun, resuming = false): void {
    const control = { stop: false };
    this.#active.set(run.id, control);
    void this.#execute(review, run, control, resuming)
      .catch((error) => {
        this.#finish(run, control.stop ? 'stopped' : 'error', error instanceof Error ? error.message : String(error));
      })
      .finally(() => this.#active.delete(run.id));
  }

  #finish(run: ReviewRun, state: ReviewRun['state'], error: string | null = null): void {
    run.state = state;
    run.finishedAt = now();
    if (error) run.error = error;
    for (const slot of run.slots ?? []) {
      if (slot.state === 'running' || (slot.state === 'pending' && state === 'stopped')) slot.state = 'stopped';
    }
    this.#save();
  }

  async #execute(review: StoredReview, run: ReviewRun, control: { stop: boolean }, resuming: boolean): Promise<void> {
    const scope = this.#scopes.get(review.scopeId);
    if (!scope) throw new Error('scope not found');
    const cwd = await this.#scopes.ensureCwd(scope);
    run.state = 'running';
    this.#save();
    const slots = run.slots ?? (run.slots = slotsFor(run.kind));
    const reviewers = slots.filter((slot) => slot.slot !== 'judge');

    await Promise.all(reviewers.map((slot) => this.#runSlot(review, run, slot, scope, cwd, control, resuming,
      reviewerPrompt(review, run, slotDir(review.id, run.id, slot.slot), slot.slot))));
    if (this.#closed) return;
    if (control.stop) return this.#finish(run, 'stopped');

    const judge = slots.find((slot) => slot.slot === 'judge');
    if (judge) {
      const ok = reviewers.filter((slot) => slot.state === 'done');
      if (!ok.length) return this.#finish(run, 'error', 'Both reviewers failed.');
      const inputs = reviewers.map((slot) => ({ label: slot.label, dir: slotDir(review.id, run.id, slot.slot), failed: slot.state !== 'done' }));
      await this.#runSlot(review, run, judge, scope, cwd, control, resuming,
        judgePrompt(review, run, inputs, slotDir(review.id, run.id, 'judge')));
      if (control.stop) return this.#finish(run, 'stopped');
      if (judge.state !== 'done') return this.#finish(run, 'error', 'The judge failed. The reviews of both reviewers are kept.');
      run.judgeSessionId = judge.sessionId;
      const result = readFindings(slotDir(review.id, run.id, 'judge'));
      run.findings = result.findings;
      run.verdict = result.verdict;
    } else {
      const only = reviewers[0]!;
      if (only.state !== 'done') return this.#finish(run, 'error', 'The reviewer failed.');
      const result = readFindings(slotDir(review.id, run.id, only.slot));
      run.findings = result.findings;
      run.verdict = result.verdict;
    }
    this.#finish(run, 'done');
  }

  async #runSlot(
    review: StoredReview,
    run: ReviewRun,
    slot: ReviewRunSlot,
    scope: Scope,
    cwd: string,
    control: { stop: boolean },
    resuming: boolean,
    prompt: string,
  ): Promise<void> {
    if (slot.state === 'done' || control.stop || this.#closed) return;
    const out = slotDir(review.id, run.id, slot.slot);
    fs.mkdirSync(out, { recursive: true });
    slot.state = 'running';
    if (resuming && slot.sessionId && this.#sessions.state(slot.sessionId)) {
      await this.#sessions.resume(slot.sessionId, `The engine stopped while you were working on this review. Continue where you left off; what you wrote so far is in ${out}.\n\n${prompt}`);
    } else {
      slot.sessionId = await this.#sessions.start({
        scope,
        cwd,
        title: `${slot.label} · PR #${review.number}`,
        prompt,
        presetId: 'code-reviewer',
        reviewId: review.id,
        skills: ['pr-review'],
        writableDirs: [out],
      });
      if (!run.sessionIds.includes(slot.sessionId)) run.sessionIds.push(slot.sessionId);
      if (slot.slot === 'judge') run.judgeSessionId = slot.sessionId;
    }
    this.#save();
    const final = await this.#waitForIdle(slot.sessionId!, control);
    slot.state = control.stop ? 'stopped' : final === 'idle' ? 'done' : 'error';
    this.#save();
  }

  /** Waits until the session leaves running/needs; returns the state it ended in. */
  async #waitForIdle(sessionId: string, control: { stop: boolean }): Promise<SessionState | null> {
    // A turn can take long; the session host is the source of truth, polled here.
    for (;;) {
      const state = this.#sessions.state(sessionId);
      if (this.#closed) return null;
      if (!state || (state !== 'running' && state !== 'needs')) return state;
      if (control.stop) {
        await this.#sessions.stop(sessionId).catch(() => undefined);
        return 'idle';
      }
      await new Promise((resolve) => setTimeout(resolve, this.#pollMs));
    }
  }

  findings(reviewId: string, runId: string): Finding[] {
    const review = this.get(reviewId);
    const run = review.runs.find((item) => item.id === runId);
    return run?.findings ?? [];
  }

  // ---------- drafts and submitting ----------

  drafts(reviewId: string): ReviewCommentDraft[] {
    return this.#data.drafts.filter((draft) => draft.reviewId === reviewId);
  }

  addDraft(reviewId: string, draft: { path: string; line: number; body: string; findingId?: string | null }): ReviewCommentDraft[] {
    const review = this.get(reviewId);
    const body = String(draft.body ?? '').trim();
    if (!body) throw fail('The comment is empty');
    // A draft belongs to the commit it was written on: the latest reviewed head, else the known head.
    const reviewed = review.runs.find((run) => run.state === 'done')?.headSha ?? null;
    const value: ReviewCommentDraft = {
      id: shortId('dr'),
      reviewId,
      path: String(draft.path ?? ''),
      line: Number.isInteger(draft.line) && draft.line > 0 ? draft.line : 1,
      body,
      findingId: draft.findingId ?? null,
      sha: reviewed ?? review.headSha ?? null,
      createdAt: now(),
    };
    this.#data.drafts.push(value);
    this.#save();
    return this.drafts(reviewId);
  }

  removeDraft(reviewId: string, draftId: string): ReviewCommentDraft[] {
    this.#data.drafts = this.#data.drafts.filter((draft) => !(draft.reviewId === reviewId && draft.id === draftId));
    this.#save();
    return this.drafts(reviewId);
  }

  /** Reads the pull request's head now and says which drafts were written on an older one. */
  async headCheck(reviewId: string): Promise<{ headSha: string | null; stale: number; from: string | null; reviewedSha: string | null }> {
    const review = this.get(reviewId);
    const pr = await this.#github.prView(ref(review));
    const head = pr.headRefOid ?? review.headSha ?? null;
    if (head && head !== review.headSha) {
      review.headSha = head;
      this.#save();
    }
    const stale = this.drafts(reviewId).filter((draft) => draft.sha && head && draft.sha !== head);
    const reviewedSha = review.runs.find((run) => run.state === 'done')?.headSha ?? null;
    return { headSha: head, stale: stale.length, from: stale[0]?.sha ?? null, reviewedSha };
  }

  /**
   * Posts the drafts as one review. Drafts on lines outside the diff cannot be
   * inline comments, so they go into the review text. When the head moved since
   * a draft was written, it refuses unless `force` is set (the UI confirms first).
   */
  async submit(reviewId: string, input: { event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'; body?: string; force?: boolean }): Promise<{ url?: string; inline: number; inReviewText: number }> {
    const review = this.get(reviewId);
    if (!['COMMENT', 'APPROVE', 'REQUEST_CHANGES'].includes(input.event)) throw fail('The event must be COMMENT, APPROVE or REQUEST_CHANGES');
    const drafts = this.drafts(reviewId);
    const text = String(input.body ?? '').trim();
    if (drafts.length === 0 && !text && input.event === 'COMMENT') {
      throw fail('Write a summary or add line comments before submitting.');
    }
    const check = await this.headCheck(reviewId);
    const head = check.headSha;
    if (check.stale && !input.force) {
      throw fail(`The pull request has new commits since ${check.stale === 1 ? 'a comment was' : `${check.stale} comments were`} written (${short(check.from)} → ${short(head)}), so their lines may have moved. Look at the diff again, or submit anyway.`, 409);
    }
    const files = await this.#github.prDiff(ref(review)).catch(() => null);
    const commentable = files ? new Map(files.map((file) => [file.path, commentableLines(file.patch)])) : null;
    const inline = drafts.filter((draft) => !commentable || commentable.get(draft.path)?.has(draft.line));
    const general = drafts.filter((draft) => !inline.includes(draft));
    const generalText = general.map((draft) => `${draft.path ? `**${draft.path}:${draft.line}**\n\n` : ''}${draft.body}`);
    const reviewBody = [text, ...generalText].filter(Boolean).join('\n\n---\n\n') || (input.event === 'REQUEST_CHANGES' ? 'Changes requested.' : '');
    const result = await this.#github.submitReview({
      ...ref(review),
      submission: {
        event: input.event,
        body: reviewBody,
        commitId: head,
        comments: inline.map((draft) => ({ path: draft.path, line: draft.line, body: draft.body })),
      },
    });
    let stored: github.GhReviewComment[] = [];
    if (inline.length && result.id) {
      stored = await this.#github.reviewInlineComments({ ...ref(review), reviewId: result.id }).catch(() => []);
    }
    const at = now();
    const used = new Set<number>();
    for (const draft of inline) {
      const match = stored.find((item) => !used.has(item.id) && item.path === draft.path && item.body === draft.body);
      if (match) used.add(match.id);
      review.posted.push({
        id: draft.id, path: draft.path, line: draft.line, body: draft.body, findingId: draft.findingId ?? null,
        sha: head, postedAt: at, ghReviewId: result.id ?? null, ghId: match?.id ?? null,
        url: match?.html_url ?? result.html_url ?? null, addressed: null,
      });
    }
    for (const draft of general) {
      review.posted.push({
        id: draft.id, path: draft.path, line: draft.line, body: draft.body, findingId: draft.findingId ?? null,
        sha: head, postedAt: at, ghReviewId: result.id ?? null, ghId: null, url: result.html_url ?? null,
        inReviewText: true, addressed: null,
      });
    }
    review.posted = review.posted.slice(-MAX_POSTED);
    review.submissions.unshift({
      id: shortId('sub'), at, event: input.event, sha: head, count: drafts.length, inline: inline.length,
      url: result.html_url ?? null, body: reviewBody.slice(0, 500),
    });
    review.submissions = review.submissions.slice(0, MAX_SUBMISSIONS);
    this.#data.drafts = this.#data.drafts.filter((draft) => draft.reviewId !== reviewId);
    this.#save();
    return { url: result.html_url, inline: inline.length, inReviewText: general.length };
  }

  async reply(reviewId: string, commentId: number, body: string): Promise<void> {
    const review = this.get(reviewId);
    await this.#github.replyToComment({ ...ref(review), commentId, body });
  }

  // ---------- addressed ----------

  /**
   * The inline review threads of the pull request on GitHub, with replies and
   * whether later commits moved the code under them (outdated). Each thread
   * carries its addressed status: the posted comment's, or the one stored for
   * a thread started outside this app.
   */
  async threads(reviewId: string): Promise<{ viewer: string | null; threads: ReviewThread[] }> {
    const review = this.get(reviewId);
    const [comments, viewer] = await Promise.all([
      this.#github.prReviewComments(ref(review)),
      this.#github.viewerLogin({ host: review.host }).catch(() => null),
    ]);
    return { viewer, threads: buildThreads(comments, review, viewer) };
  }

  /** Marks a posted comment or a GitHub thread by hand; `null` clears it. */
  mark(reviewId: string, input: { postedId?: string; threadId?: number | string; status: AddressedStatus | null }): StoredReview {
    const review = this.get(reviewId);
    if (input.status !== null && !ADDRESSED.includes(input.status)) throw fail('Invalid status');
    const verdict: AddressedVerdict | null = input.status
      ? { status: input.status, evidence: 'Marked by you', at: now(), sha: review.headSha ?? null, manual: true }
      : null;
    const posted = input.postedId
      ? review.posted.find((item) => item.id === input.postedId)
      : review.posted.find((item) => item.ghId !== null && String(item.ghId) === String(input.threadId));
    if (posted) posted.addressed = verdict;
    else if (input.threadId !== undefined && input.threadId !== null && String(input.threadId)) {
      if (verdict) review.threadStatus[String(input.threadId)] = verdict;
      else delete review.threadStatus[String(input.threadId)];
    } else {
      throw fail('There is no such comment', 404);
    }
    this.#save();
    return review;
  }

  /**
   * Starts a read-only session that judges whether the code at the current head
   * addresses some posted comments (all of them when none are named) and GitHub
   * threads. Its answers land on the comments when the session ends.
   */
  async checkAddressed(reviewId: string, input: { postedIds?: string[]; threadIds?: Array<number | string> } = {}): Promise<AddressedCheck> {
    const review = this.get(reviewId);
    const scope = this.#scopes.get(review.scopeId);
    if (!scope) throw fail('scope not found', 404);
    if (review.checks.some((check) => check.state === 'running')) throw fail('A check is already running for this pull request', 409);
    const postedIds = input.postedIds ?? [];
    const threadIds = (input.threadIds ?? []).map(String);
    const items: AddressedItem[] = review.posted
      .filter((item) => (!postedIds.length && !threadIds.length) || postedIds.includes(item.id))
      .map((item) => ({ id: item.id, path: item.path, line: item.line, body: item.body, sha: item.sha }));
    if (threadIds.length) {
      const { threads } = await this.threads(reviewId);
      for (const thread of threads.filter((item) => threadIds.includes(String(item.id)))) {
        if (thread.postedId && items.some((item) => item.id === thread.postedId)) continue;
        items.push({
          id: String(thread.id),
          path: thread.path,
          line: thread.line,
          body: [thread.body, ...thread.replies.map((reply) => `${reply.author ?? 'someone'}: ${reply.body}`)].join('\n\n'),
          sha: null,
        });
      }
    }
    if (!items.length) throw fail('There are no posted comments to check yet');
    const pr = await this.#github.prView(ref(review)).catch(() => null);
    if (pr?.headRefOid) review.headSha = pr.headRefOid;
    const check: AddressedCheck = {
      id: shortId('chk'),
      state: 'running',
      createdAt: now(),
      finishedAt: null,
      headSha: review.headSha ?? null,
      sessionId: null,
      ids: items.map((item) => item.id),
    };
    const out = path.join(paths.reviews(), review.id, 'checks', check.id);
    fs.mkdirSync(out, { recursive: true });
    const cwd = await this.#scopes.ensureCwd(scope);
    check.sessionId = await this.#sessions.start({
      scope,
      cwd,
      title: `Addressed check · PR #${review.number}`,
      prompt: addressedPrompt(review, check.headSha, items, out),
      presetId: 'code-reviewer',
      reviewId: review.id,
      skills: [],
      writableDirs: [out],
    });
    review.checks.unshift(check);
    review.checks = review.checks.slice(0, MAX_CHECKS);
    this.#save();
    const control = { stop: false };
    void this.#waitForIdle(check.sessionId, control)
      .then((state) => this.#checkFinished(review, check, out, state))
      .catch((error) => {
        check.state = 'error';
        check.error = error instanceof Error ? error.message : String(error);
        check.finishedAt = now();
        this.#save();
      });
    return check;
  }

  #checkFinished(review: StoredReview, check: AddressedCheck, out: string, state: SessionState | null): void {
    const results = readAddressed(out);
    const at = now();
    let answered = 0;
    for (const result of results) {
      if (!check.ids.includes(result.id)) continue;
      const verdict: AddressedVerdict = { status: result.status, evidence: result.evidence, at, sha: check.headSha, checkId: check.id };
      const posted = review.posted.find((item) => item.id === result.id || (item.ghId !== null && String(item.ghId) === result.id));
      if (posted) posted.addressed = verdict;
      else review.threadStatus[result.id] = verdict;
      answered += 1;
    }
    check.answered = answered;
    check.state = state === 'idle' || answered ? 'done' : 'error';
    if (check.state === 'error') check.error = 'The check did not write addressed.json.';
    check.finishedAt = at;
    this.#save();
  }
}

interface AddressedItem {
  id: string;
  path: string;
  line: number | null;
  body: string;
  sha: string | null;
}

function normalize<T extends Review & { scopeId: string }>(review: T): T & StoredReview {
  const stored = review as T & StoredReview;
  stored.runs ??= [];
  stored.posted ??= [];
  stored.submissions ??= [];
  stored.checks ??= [];
  stored.threadStatus ??= {};
  return stored;
}

const ref = (review: Review) => ({ host: review.host, repo: review.repo, number: review.number });
const runDir = (reviewId: string, runId: string) => path.join(paths.reviews(), reviewId, runId);
const slotDir = (reviewId: string, runId: string, slot: ReviewRunSlot['slot']) => path.join(runDir(reviewId, runId), slot === 'review' ? 'review' : slot === 'judge' ? 'judge' : `review-${slot}`);

function slotsFor(kind: ReviewRun['kind']): ReviewRunSlot[] {
  if (kind === 'single') return [{ slot: 'review', label: 'Reviewer', sessionId: null, state: 'pending' }];
  return [
    { slot: 'a', label: 'Reviewer A', sessionId: null, state: 'pending' },
    { slot: 'b', label: 'Reviewer B', sessionId: null, state: 'pending' },
    { slot: 'judge', label: 'Judge', sessionId: null, state: 'pending' },
  ];
}

/** New-file line numbers that can carry an inline comment: added and context lines inside a hunk. */
export function commentableLines(patch: string): Set<number> {
  const lines = new Set<number>();
  let next = 0;
  let inHunk = false;
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      next = Number(hunk[1]);
      inHunk = true;
      continue;
    }
    if (!inHunk || line.startsWith('\\')) continue;
    if (line.startsWith('diff --git')) {
      inHunk = false;
      continue;
    }
    if (line.startsWith('-')) continue;
    if (line.startsWith('+') || line.startsWith(' ')) {
      lines.add(next);
      next += 1;
    }
  }
  return lines;
}

/** Groups the pull request's review comments into threads (a root and its replies). */
export function buildThreads(
  comments: github.GhReviewComment[],
  review: Pick<StoredReview, 'posted' | 'threadStatus'>,
  viewer: string | null,
): ReviewThread[] {
  const roots = comments.filter((comment) => !comment.in_reply_to_id);
  return roots.map((root) => {
    const posted = review.posted.find((item) => item.ghId === root.id) ?? null;
    const author = root.user?.login ?? null;
    return {
      id: root.id,
      path: root.path,
      line: root.line ?? root.original_line ?? null,
      outdated: root.line === null || root.line === undefined,
      url: root.html_url ?? null,
      author,
      body: root.body,
      createdAt: root.created_at ?? null,
      replies: comments
        .filter((comment) => comment.in_reply_to_id === root.id)
        .map((reply) => ({ author: reply.user?.login ?? null, body: reply.body, createdAt: reply.created_at ?? null, url: reply.html_url ?? null })),
      postedId: posted?.id ?? null,
      mine: !!posted || (!!viewer && author === viewer),
      addressed: posted?.addressed ?? review.threadStatus[String(root.id)] ?? null,
    };
  });
}

// ---------- prompts ----------

const READ_ONLY_RULES = 'You are reviewing the pull request of someone else. This session is read-only by policy: you cannot '
  + 'change a file of the repository, run git commands that change it, push, or post to GitHub; those calls are refused. '
  + 'Only the app posts, and only what the user submits. Nobody watches this session: do not ask the user questions. '
  + 'Decide yourself and state your assumptions in the review.';

function fetching(review: Review): string {
  return `Read the pull request with the gh CLI (GH_HOST=${review.host}): \`gh pr view ${review.number} --repo ${review.repo} --json title,body,files,commits,reviews,comments,headRefOid,baseRefName\`, `
    + `\`gh pr diff ${review.number} --repo ${review.repo}\` and \`gh api repos/${review.repo}/pulls/${review.number}/comments\`. `
    + 'The working folder may be on another branch: the diff is the source of truth for what changed, the folder is context.';
}

const FINDINGS_SHAPE = '{ "version": 1, "headSha": "<the head commit you reviewed>", "verdict": "APPROVE" | "APPROVE_WITH_CHANGES" | "REVISE", '
  + '"summary": "<one or two sentences>", "findings": [ { "id": "B1", "severity": "blocker" | "major" | "minor" | "nit" | "info", '
  + '"file": "<path as in the diff>", "line": 12, "problem": "what is wrong and why it matters", "fix": "what to do", "code": "optional replacement code" } ] }';

export function reviewerPrompt(review: Review, run: Pick<ReviewRun, 'headSha'>, outDir: string, slot: ReviewRunSlot['slot']): string {
  const second = slot === 'a' || slot === 'b'
    ? 'You are one of two reviewers who review this pull request independently and in parallel: do your own complete review and do not look for the other reviewer\'s files.\n\n'
    : '';
  return `Review pull request #${review.number} in ${review.host}/${review.repo}: "${review.title}".\n`
    + `Reviewed head commit: ${run.headSha ?? 'the current head'}\n\n`
    + 'Follow the pr-review skill (PR mode). '
    + `${READ_ONLY_RULES}\n\n${second}${fetching(review)}\n\n`
    + `Write your results only in ${outDir}:\n`
    + `1. review.md: the Markdown review in the pr-review template, ending with a line \`VERDICT: <verdict>\`. Create it early and keep it up to date.\n`
    + `2. findings.json when the review is done, repeating every finding: ${FINDINGS_SHAPE}. `
    + 'A finding that points at code uses a line of the new version of the file, inside the diff when possible (only those lines can get an inline comment).\n'
    + 'Only report findings you are confident about; a wrong finding is worse than a missing one. Reply with a short summary when you are done.';
}

export function judgePrompt(review: Review, run: Pick<ReviewRun, 'headSha'>, inputs: Array<{ label: string; dir: string; failed: boolean }>, outDir: string): string {
  const list = inputs.map((input) => `- ${input.label}: ${input.dir}${input.failed ? ' (this reviewer failed: the folder may be empty or partial)' : ''}`).join('\n');
  return `You are the judge of a two-reviewer code review of pull request #${review.number} in ${review.host}/${review.repo}: "${review.title}".\n`
    + `Reviewed head commit: ${run.headSha ?? 'the current head'}\n\n`
    + `${READ_ONLY_RULES}\n\nThe reviewers' folders (each holds review.md and findings.json; read them, never change them):\n${list}\n\n`
    + `${fetching(review)}\n\n`
    + 'Verify EVERY finding yourself against the diff and the code. Drop findings that are wrong, not caused by this pull request, '
    + 'or that you cannot verify; merge the ones with the same root cause. Do not keep a finding because both reviewers made it.\n\n'
    + `Write the merged result only in ${outDir}: review.md (the pr-review template, saying it is a merged review of two reviewers `
    + `verified by a judge, ending with \`VERDICT: <verdict>\`) and findings.json in this shape: ${FINDINGS_SHAPE}, where each finding `
    + 'also has "reviewers": ["A"] | ["B"] | ["A","B"], plus a top-level "dropped": [ { "id", "reason" } ] for what you rejected.';
}

export function addressedPrompt(review: Review, headSha: string | null, items: AddressedItem[], outDir: string): string {
  const rows = items.map((item) => [
    `- id: ${item.id}`,
    `  file: ${item.path || '(general comment)'}${item.line ? `:${item.line}` : ''}`,
    item.sha ? `  written on commit: ${item.sha}` : null,
    `  comment: ${JSON.stringify(item.body)}`,
  ].filter(Boolean).join('\n')).join('\n');
  return `The user left review comments on pull request #${review.number} in ${review.host}/${review.repo}: "${review.title}". `
    + `The author may have pushed changes since. For each comment below, decide whether the code at the current head ${headSha ?? ''} addresses it.\n\n`
    + `${READ_ONLY_RULES}\n\n${fetching(review)} Read the replies on each thread too: an answer of the author counts for what it says, `
    + 'but judge the code, not only the words. Use read-only git commands (git log, git diff <commit>..<head>) to see what changed since a comment was written.\n\n'
    + `The comments:\n${rows}\n\n`
    + `Write ${outDir}/addressed.json (and only that file): { "headSha": "<head>", "results": [ { "id": "<the comment id>", `
    + '"status": "addressed" | "partial" | "not-addressed" | "unclear", "evidence": "<one or two sentences, with file:line>" } ] }. '
    + 'Give one result for every comment; "unclear" is for what you cannot verify, saying why.';
}

// ---------- reading what the agents wrote ----------

export function readFindings(dir: string): { findings: Finding[]; verdict: string | null } {
  let raw: { findings?: Array<Partial<Finding> & { file?: string; problem?: string; title?: string }>; verdict?: unknown } = {};
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  } catch {
    return { findings: [], verdict: verdictFromMarkdown(dir) };
  }
  const list = Array.isArray(raw.findings) ? raw.findings : [];
  const findings = list
    .filter((item) => item && (item.problem || item.file || item.title))
    .map((item, index) => ({
      id: String(item.id ?? `F${index + 1}`),
      severity: (['blocker', 'major', 'minor', 'nit', 'info'] as const).includes(item.severity as Finding['severity'])
        ? (item.severity as Finding['severity'])
        : 'minor',
      file: String(item.file ?? ''),
      line: typeof item.line === 'number' && Number.isInteger(item.line) && item.line > 0 ? item.line : null,
      problem: String(item.problem ?? item.title ?? ''),
      fix: item.fix ? String(item.fix) : undefined,
      code: item.code ? String(item.code) : undefined,
      reviewers: Array.isArray(item.reviewers) ? item.reviewers.map(String) : undefined,
    }));
  const verdict = typeof raw.verdict === 'string' && raw.verdict.trim() ? raw.verdict.trim() : verdictFromMarkdown(dir);
  return { findings, verdict };
}

function verdictFromMarkdown(dir: string): string | null {
  try {
    const text = fs.readFileSync(path.join(dir, 'review.md'), 'utf8');
    return /VERDICT:\s*([A-Z_]+)/.exec(text)?.[1] ?? null;
  } catch {
    return null;
  }
}

function readAddressed(dir: string): Array<{ id: string; status: AddressedStatus; evidence: string }> {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'addressed.json'), 'utf8')) as { results?: unknown };
    if (!Array.isArray(raw.results)) return [];
    return raw.results
      .filter((item): item is { id: unknown; status: AddressedStatus; evidence?: unknown } =>
        !!item && typeof item === 'object' && ADDRESSED.includes((item as { status?: AddressedStatus }).status as AddressedStatus))
      .map((item) => ({ id: String(item.id), status: item.status, evidence: String(item.evidence ?? '').slice(0, 1000) }));
  } catch {
    return [];
  }
}
