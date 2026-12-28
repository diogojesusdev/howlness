/**
 * The state of the PR Reviews screen: the pull request being reviewed, what is read from GitHub about it, and what the
 * user has written so far. The components only draw it. What the user typed is kept per pull request, so moving between
 * pull requests or tabs never loses a word.
 */
import { tick } from 'svelte';
import type {
  AddressedStatus, DiffFile, Finding, Review, ReviewCommentDraft, ReviewConfiguration, ReviewCriteria, ReviewFile, ReviewFreshness,
  ReviewGroup, ReviewItemFreshness, ReviewRun, ReviewThread, SessionSummary,
} from '@howlness/protocol';
import { api, ApiError } from '../api';
import { githubNames } from '../githubNames.svelte';
import { findingComment, findingQuote, threadQuote } from '../reviewLinks';
import { store } from '../store.svelte';
import { ACTIVE_RUN, defaultRun, findingStanding, fromFinding, listedFiles, patchMark, sortFindings, type Standing } from './model';
import { treeOrder } from './fileTree';
import { linesRef } from './selectionQuote';

export type PanelTab = 'findings' | 'conversation' | 'chat';
export type ReviewEvent = 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';

/** What the user has written or opened on one pull request, kept while the app runs. */
interface Local {
  summary: string | null;
  event: ReviewEvent;
  /** Reworded comments, by `<runId>:<findingId>`. */
  texts: Record<string, string>;
  replies: Record<number, string>;
  runId: string | null;
  /** Inline cards opened or closed by hand, by item key. */
  open: Record<string, boolean>;
  /** Files folded or unfolded by hand; a viewed file is folded unless it is here. */
  folded: Record<string, boolean>;
  /** Folders of the file list folded or unfolded by hand; a folder whose files are all viewed is folded unless it is here. */
  dirs: Record<string, boolean>;
}

/** What the user is writing on a line of the diff. */
export interface LineComment { path: string; line: number; startLine: number | null; body: string }

/** A file with more changed lines than this starts folded: a lock file must not stand between two real ones. */
const LARGE_FILE = 1200;

const newLocal = (): Local => ({ summary: null, event: 'COMMENT', texts: {}, replies: {}, runId: null, open: {}, folded: {}, dirs: {} });
export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

class ReviewDesk {
  files = $state<DiffFile[] | null>(null);
  diffError = $state<string | null>(null);
  /** Why an action did not work, for the ones that say so where they were started instead of in a toast. */
  failed = $state<Record<string, string>>({});
  threads = $state<ReviewThread[] | null>(null);
  threadsError = $state<string | null>(null);
  viewer = $state<string | null>(null);
  freshness = $state<ReviewFreshness | null>(null);
  /** Why GitHub could not be asked for news; the last answer stays on screen. */
  pollError = $state<string | null>(null);
  tab = $state<PanelTab>('findings');
  /** The finding or thread the user is on: marked in the list and in the diff. */
  current = $state<string | null>(null);
  currentFile = $state<string | null>(null);
  line = $state<LineComment | null>(null);
  /** The findings whose comment is being reworded. */
  editing = $state<Record<string, boolean>>({});
  /** Actions on their way to the engine, by key: their buttons show a spinner. */
  busy = $state<Record<string, boolean>>({});
  /** The pending GitHub review follows the drafts by itself; this says how that is going. */
  sync = $state<{ state: 'idle' | 'saving' | 'failed' | 'moved'; error: string | null }>({ state: 'idle', error: null });
  /** The session the chat tab shows, when the user picked one. */
  chatId = $state<string | null>(null);
  /** The form that adds a pull request is open. */
  adding = $state(false);
  /** The pull requests whose files the list shows: the one on screen and those of its Jira issue opened before it. */
  listed = $state<string[]>([]);
  /** The last diff read of each pull request, so a listed one keeps its files while another is on screen. */
  #diffs = $state.raw<Record<string, DiffFile[]>>({});
  /** Set by the page: opens the side panel. */
  reveal: () => void = () => {};

  #locals = $state<Record<string, Local>>({});
  #scrollTurn = 0;
  #loaded: string | null = null;
  #polling = false;
  #syncing = new Map<string, { again: boolean; force: boolean }>();
  #sources = $state<Record<string, ReviewFile>>({});

  readonly review = $derived<Review | null>(store.reviews.find((item) => item.id === store.reviewId) ?? store.reviews[0] ?? null);
  readonly local = $derived<Local>((this.review && this.#locals[this.review.id]) || newLocal());
  readonly run = $derived<ReviewRun | null>(this.review?.runs.find((run) => run.id === this.local.runId) ?? defaultRun(this.review?.runs ?? []));
  readonly activeRun = $derived<ReviewRun | null>(this.review?.runs.find((run) => ACTIVE_RUN.has(run.state)) ?? null);
  readonly checking = $derived(this.review?.checks?.find((check) => check.state === 'running') ?? null);
  readonly findings = $derived(sortFindings(this.run?.findings ?? [], this.files ?? []));
  readonly standings = $derived.by(() => {
    const map = new Map<string, Standing>();
    if (this.run && this.review) for (const finding of this.findings) map.set(finding.id, findingStanding(finding, this.run, this.review, store.drafts));
    return map;
  });
  readonly openFindings = $derived(this.findings.filter((finding) => this.standings.get(finding.id) === 'open'));
  readonly pr = $derived(this.freshness?.pr ?? null);
  /** GitHub refuses an approval or a change request on one's own pull request. */
  readonly own = $derived(!!this.viewer && !!this.pr?.author && this.viewer.toLowerCase() === this.pr.author.toLowerCase());
  readonly closed = $derived(!!this.pr && this.pr.state !== 'OPEN');
  readonly viewedCount = $derived((this.files ?? []).filter((file) => this.isViewed(file)).length);
  /** The sessions of this pull request, the newest first: its reviewers, judges, checks and conversations. */
  readonly sessions = $derived.by<SessionSummary[]>(() => {
    const id = this.review?.id;
    if (!id) return [];
    return (store.app?.sessions ?? []).filter((session) => session.reviewId === id && !session.archivedAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
  /** The session a question goes to: the one picked, else the main one of the newest review, else the conversation. */
  readonly chatSession = $derived.by<SessionSummary | null>(() => {
    const byId = (id: string | null | undefined) => this.sessions.find((session) => session.id === id) ?? null;
    if (byId(this.chatId)) return byId(this.chatId);
    for (const run of this.review?.runs ?? []) {
      const found = byId(run.judgeSessionId) ?? byId(run.slots?.find((slot) => slot.slot === 'review')?.sessionId) ?? byId(run.sessionIds[0]);
      if (found) return found;
    }
    return byId(this.review?.chatSessionId);
  });

  // ---------- opening and refreshing ----------

  /** Shows a pull request: called when another one is selected. Reads the diff, the threads and the drafts at once. */
  open(id: string): void {
    this.groupKey = null;
    if (this.#loaded === id) return;
    this.#loaded = id;
    this.#locals[id] ??= newLocal();
    store.reviewId = id;
    this.listed = listedFiles(this.listed, id, store.reviews);
    store.drafts = [];
    this.files = null;
    this.diffError = null;
    this.threads = null;
    this.threadsError = null;
    this.freshness = null;
    this.pollError = null;
    this.current = null;
    this.currentFile = null;
    this.line = null;
    this.peek = null;
    this.editing = {};
    this.sync = { state: 'idle', error: null };
    this.chatId = null;
    void store.loadReviewDrafts(id).catch((error) => store.toast('error', errorText(error)));
    void this.loadDiff();
    void this.loadThreads();
    void this.poll();
  }

  #isOpen(id: string): boolean { return this.#loaded === id; }

  async loadDiff(): Promise<void> {
    const id = this.#loaded;
    if (!id) return;
    try {
      const diff = await api.get<{ files: DiffFile[] }>(`/api/reviews/${id}/diff`);
      if (!this.#isOpen(id)) return;
      // The diff reads in the order of the file tree: the suggested reading order when the engine has one (ADR-0059).
      const files = treeOrder(diff.files);
      this.files = files;
      this.#diffs = { ...this.#diffs, [id]: files };
      this.diffError = null;
    } catch (error) {
      if (this.#isOpen(id)) this.diffError = errorText(error);
    }
  }

  async loadThreads(): Promise<void> {
    const id = this.#loaded;
    const host = this.review?.host;
    if (!id || !host) return;
    try {
      const result = await store.loadReviewThreads(id);
      if (!this.#isOpen(id)) return;
      for (const thread of result.threads) for (const post of [thread, ...thread.replies]) githubNames.remember(host, post.author, post.authorName);
      this.threads = result.threads;
      this.viewer = result.viewer;
      this.threadsError = null;
    } catch (error) {
      if (this.#isOpen(id)) this.threadsError = errorText(error);
    }
  }

  /** Asks GitHub for news of the pull request; new commits bring the new diff and threads with them. */
  async poll(): Promise<void> {
    const id = this.#loaded;
    if (!id || this.#polling) return;
    this.#polling = true;
    try {
      const result = await store.reviewFreshness(id);
      if (!this.#isOpen(id)) return;
      const moved = !!this.freshness && this.freshness.headSha !== result.headSha;
      this.freshness = result;
      this.pollError = result.error ?? null;
      if (result.pr) {
        githubNames.load(this.review?.host, [result.pr.author, ...result.pr.reviewers.map((item) => item.login), ...result.pr.comments.map((item) => item.author)]);
      }
      if (moved) {
        this.#sources = {};
        await store.loadReviews();
        void this.loadDiff();
        void this.loadThreads();
      }
    } catch (error) {
      if (this.#isOpen(id)) this.pollError = errorText(error);
    } finally {
      this.#polling = false;
      // The user moved to another pull request while this one was being asked about.
      if (this.#loaded && this.#loaded !== id) void this.poll();
    }
  }

  person(login: string | null | undefined, name?: string | null): string {
    return githubNames.label(this.review?.host, login, name);
  }

  // ---------- small actions ----------

  /** Runs one action with its button busy, and says what went wrong. Answers whether it worked. */
  async act(key: string, work: () => Promise<unknown>, done?: string, inPlace = false): Promise<boolean> {
    if (this.busy[key]) return false;
    this.busy[key] = true;
    delete this.failed[key];
    try {
      await work();
      if (done) store.toast('info', done);
      return true;
    } catch (error) {
      if (inPlace) this.failed[key] = errorText(error);
      else store.toast('error', errorText(error));
      return false;
    } finally {
      delete this.busy[key];
    }
  }

  // ---------- reading the diff ----------

  /** The changed files of a listed pull request: none until its diff was read once. */
  filesOf(id: string): DiffFile[] {
    return (this.review?.id === id ? this.files : null) ?? this.#diffs[id] ?? [];
  }

  isViewed(file: DiffFile): boolean {
    return this.review?.viewed?.[file.path] === patchMark(file.patch);
  }

  isFolded(file: DiffFile): boolean {
    return this.local.folded[file.path] ?? (this.isViewed(file) || file.added + file.removed > LARGE_FILE);
  }

  setViewed(file: DiffFile, viewed: boolean): void {
    const review = this.review;
    if (!review) return;
    const mark = viewed ? patchMark(file.patch) : null;
    // Drawn at once: the engine only has to remember it.
    const next = { ...(review.viewed ?? {}) };
    if (mark) next[file.path] = mark;
    else delete next[file.path];
    review.viewed = next;
    delete this.local.folded[file.path];
    void this.act(`viewed:${file.path}`, () => api.post(`/api/reviews/${review.id}/viewed`, { path: file.path, mark }));
  }

  source(path: string): string[] | null {
    return this.#sources[path]?.lines ?? null;
  }

  /** Reads the whole file once, for the lines its diff leaves out. */
  async loadSource(path: string): Promise<boolean> {
    const id = this.#loaded;
    if (!id) return false;
    if (this.#sources[path]) return true;
    return this.act(`source:${path}`, async () => {
      const file = await api.get<ReviewFile>(`/api/reviews/${id}/file?${new URLSearchParams({ path })}`);
      if (this.#isOpen(id)) this.#sources[path] = file;
    });
  }

  /**
   * Brings something of the diff into view. Files are drawn when they come near, so what is above the target can change
   * height on the way: it jumps, then settles once those files are drawn. A card also waits for the lines around it.
   */
  async #scrollTo(selector: string, block: ScrollLogicalPosition): Promise<void> {
    const turn = ++this.#scrollTurn;
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const target = () => document.querySelector<HTMLElement>(selector);
    await tick();
    // Picked before the changes were loaded: it goes there once they are.
    for (let tries = 0; !target() && tries < 150 && turn === this.#scrollTurn; tries += 1) await pause(100);
    for (const wait of [0, 60, 160, 400, 900]) {
      if (wait) await pause(wait);
      if (turn !== this.#scrollTurn) return;
      const element = target();
      // Something taller than the pane is read from its top, not from its middle.
      const room = element?.closest('.rv-scroll')?.clientHeight ?? 0;
      element?.scrollIntoView({ block: element.offsetHeight > room * 0.75 ? 'start' : block });
    }
  }

  /** The user scrolls by hand: nothing may pull the page back. */
  releaseScroll(): void { this.#scrollTurn += 1; }

  unfold(path: string): void {
    const file = this.files?.find((item) => item.path === path);
    if (file && this.isFolded(file)) this.local.folded[path] = false;
  }

  goToFile(path: string): void {
    this.currentFile = path;
    void this.#scrollTo(`[data-file="${CSS.escape(path)}"]`, 'start');
  }

  /** A folder of a listed pull request's file list folded or unfolded by hand; undefined when the user left it. */
  dirFolded(reviewId: string, key: string): boolean | undefined {
    return this.#locals[reviewId]?.dirs[key];
  }

  foldDir(reviewId: string, key: string, folded: boolean): void {
    (this.#locals[reviewId] ??= newLocal()).dirs[key] = folded;
  }

  /** The first file after the one on screen that is not marked as viewed, going round to the top; null when all are. */
  nextUnviewed(): DiffFile | null {
    const files = this.files ?? [];
    const at = files.findIndex((file) => file.path === this.currentFile);
    for (let step = 1; step <= files.length; step += 1) {
      const file = files[(at + step + files.length) % files.length]!;
      if (!this.isViewed(file)) return file;
    }
    return null;
  }

  goToNextUnviewed(): void {
    const file = this.nextUnviewed();
    if (!file) return;
    this.unfold(file.path);
    this.goToFile(file.path);
  }

  /** Opens a card in the diff and brings it into view. */
  goTo(key: string, path: string): void {
    this.current = key;
    this.currentFile = path;
    this.local.open[key] = true;
    this.unfold(path);
    void this.#scrollTo(`[data-card="${CSS.escape(key)}"]`, 'center');
  }

  /** The lines a link pointed at: unfolded if the diff leaves them out, and tinted. */
  peek = $state<{ path: string; from: number; to: number } | null>(null);

  /** Goes to a file the pull request changes, at a line when one is given. Answers false for any other file. */
  goToLine(path: string, from: number | null, to: number | null): boolean {
    if (!this.files?.some((file) => file.path === path)) return false;
    if (!from) {
      this.goToFile(path);
      return true;
    }
    this.peek = { path, from, to: to ?? from };
    this.currentFile = path;
    this.unfold(path);
    void this.#scrollTo(`[data-file="${CSS.escape(path)}"] [data-line="${from}"]`, 'center');
    return true;
  }

  goToFinding(finding: Finding): void { this.goTo(`f:${finding.id}`, finding.file); }

  /** The next finding still to decide after the current one, wrapping around; the previous with `step` -1. */
  stepFinding(step: 1 | -1 = 1): void {
    const open = this.openFindings;
    if (!open.length) return;
    const at = this.findings.findIndex((finding) => `f:${finding.id}` === this.current);
    const ahead = step === 1 ? this.findings.slice(at + 1) : this.findings.slice(0, Math.max(0, at)).reverse();
    const next = ahead.find((finding) => open.includes(finding)) ?? (step === 1 ? open[0] : open.at(-1));
    if (next) this.goToFinding(next);
  }

  showTab(tab: PanelTab): void {
    this.tab = tab;
    this.reveal();
  }

  // ---------- findings ----------

  #textKey(finding: Finding): string { return `${this.run?.id}:${finding.id}`; }

  draftOf(finding: Finding): ReviewCommentDraft | null {
    const run = this.run;
    return run ? store.drafts.find((draft) => !draft.inReplyTo && fromFinding(draft, finding, run)) ?? null : null;
  }

  /** The comment the author would get for a finding: what the user reworded, else what is saved, else the reviewer's words. */
  textOf(finding: Finding): string {
    return this.local.texts[this.#textKey(finding)] ?? this.draftOf(finding)?.body ?? findingComment(finding);
  }

  setText(finding: Finding, text: string): void { this.local.texts[this.#textKey(finding)] = text; }

  cancelEdit(finding: Finding): void {
    delete this.local.texts[this.#textKey(finding)];
    delete this.editing[finding.id];
  }

  freshnessOf(finding: Finding): ReviewItemFreshness {
    return this.freshness?.findings[`${this.run?.id}:${finding.id}`] ?? 'current';
  }

  /** Puts findings in the review being written, with their comment as it reads now. Nothing is published. */
  async addFindings(list: Finding[]): Promise<void> {
    const id = this.review?.id;
    const run = this.run;
    if (!id || !run) return;
    for (const finding of list) {
      const body = this.textOf(finding).trim();
      if (!body || this.standings.get(finding.id) === 'posted') continue;
      const existing = this.draftOf(finding);
      const ok = await this.act(`f:${finding.id}`, () => (existing
        ? store.updateReviewDraft(id, existing.id, body)
        : store.addDraft(id, { path: finding.file, line: finding.line ?? 1, startLine: finding.startLine ?? null, body, findingId: finding.id, runId: run.id })));
      if (!ok) break;
      this.cancelEdit(finding);
      delete this.local.open[`f:${finding.id}`];
    }
    this.syncSoon(id);
  }

  async setDismissed(finding: Finding, dismissed: boolean): Promise<void> {
    const review = this.review;
    const run = this.run;
    if (!review || !run) return;
    const key = `${run.id}:${finding.id}`;
    const next = { ...(review.dismissed ?? {}) };
    if (dismissed) next[key] = { at: new Date().toISOString() };
    else delete next[key];
    review.dismissed = next;
    delete this.local.open[`f:${finding.id}`];
    delete this.editing[finding.id];
    await this.act(`f:${finding.id}`, () => api.post(`/api/reviews/${review.id}/dismissed`, { runId: run.id, findingId: finding.id, dismissed }));
  }

  /** Publishes one comment now, outside the review being written. */
  async postNow(finding: Finding): Promise<boolean> {
    const id = this.review?.id;
    const run = this.run;
    if (!id || !run) return false;
    const body = this.textOf(finding).trim();
    const draft = this.draftOf(finding);
    const ok = await this.act(`f:${finding.id}`, async () => {
      if (draft) await store.removeDraft(id, draft.id);
      const posted = await store.postReviewComment(id, {
        path: finding.file, line: finding.line!, startLine: finding.startLine ?? null, body, findingId: finding.id, runId: run.id,
        force: this.freshnessOf(finding) !== 'current',
      });
      store.toast('info', posted.inReviewText ? 'Posted as a general comment: its line is outside the diff.' : 'Comment posted on GitHub.');
    });
    if (ok) {
      this.cancelEdit(finding);
      delete this.local.open[`f:${finding.id}`];
      void this.loadThreads();
    }
    return ok;
  }

  // ---------- comments of the user ----------

  async addLineComment(): Promise<void> {
    const id = this.review?.id;
    const line = this.line;
    if (!id || !line?.body.trim()) return;
    const ok = await this.act('line', () => store.addDraft(id, { path: line.path, line: line.line, startLine: line.startLine, body: line.body.trim() }));
    if (!ok) return;
    this.line = null;
    this.syncSoon(id);
  }

  async updateDraft(draft: ReviewCommentDraft, body: string): Promise<boolean> {
    const ok = await this.act(`d:${draft.id}`, () => store.updateReviewDraft(draft.reviewId, draft.id, body.trim()));
    if (ok) this.syncSoon(draft.reviewId);
    return ok;
  }

  removeDraft(draft: ReviewCommentDraft): Promise<boolean> {
    return this.act(draft.findingId ? `f:${draft.findingId}` : `d:${draft.id}`, () => store.removeDraft(draft.reviewId, draft.id));
  }

  repliesTo(thread: ReviewThread): ReviewCommentDraft[] {
    return store.drafts.filter((draft) => draft.inReplyTo === thread.id);
  }

  /** Answers a thread: with the review when it is submitted, or at once. */
  async reply(thread: ReviewThread, now: boolean): Promise<void> {
    const id = this.review?.id;
    const body = (this.local.replies[thread.id] ?? '').trim();
    if (!id || !body) return;
    const ok = await this.act(`t:${thread.id}`, async () => {
      if (now) await store.replyToThread(id, thread.id, body);
      else await store.addDraft(id, { path: thread.path, line: thread.line ?? 1, body, inReplyTo: thread.id, inReplyToNode: thread.nodeId });
    }, now ? 'Reply posted on GitHub.' : undefined);
    if (!ok) return;
    this.local.replies[thread.id] = '';
    if (now) await this.loadThreads();
    else this.syncSoon(id);
  }

  async mark(thread: ReviewThread, status: AddressedStatus | null): Promise<void> {
    const id = this.review?.id;
    if (!id) return;
    if (await this.act(`t:${thread.id}`, () => store.markAddressed(id, { threadId: thread.id, status }))) await this.loadThreads();
  }

  async checkAddressed(threads: ReviewThread[]): Promise<void> {
    const id = this.review?.id;
    if (!id || !threads.length) return;
    await this.act('check', () => store.checkAddressed(id, { threadIds: threads.map((thread) => thread.id) }), 'Checking the current code against those comments.');
  }

  // ---------- the pending review on GitHub ----------

  /** The text of the review: what the user wrote, else what is already saved with the pending review. */
  get summary(): string {
    return this.local.summary ?? this.review?.pendingReview?.summary ?? '';
  }

  set summary(text: string) { this.local.summary = text; }

  /**
   * Saves the drafts to the private pending review on GitHub in the background, one save at a time: a change made
   * while one is on its way starts another when it ends. Nobody but the user sees them until the review is submitted.
   */
  syncSoon(id: string, force = false): void {
    const running = this.#syncing.get(id);
    if (running) {
      running.again = true;
      running.force ||= force;
      return;
    }
    const state = { again: false, force };
    this.#syncing.set(id, state);
    const show = (value: ReviewDesk['sync']) => { if (this.#isOpen(id)) this.sync = value; };
    void (async () => {
      try {
        do {
          state.again = false;
          show({ state: 'saving', error: null });
          const text = this.#locals[id]?.summary ?? store.reviews.find((item) => item.id === id)?.pendingReview?.summary ?? '';
          await store.saveReviewDraft(id, text, state.force);
          show({ state: 'idle', error: null });
        } while (state.again);
      } catch (error) {
        const message = errorText(error);
        show({ state: /new commits/i.test(message) ? 'moved' : 'failed', error: message });
      } finally {
        this.#syncing.delete(id);
      }
    })();
  }

  async submit(force: boolean): Promise<boolean> {
    const review = this.review;
    if (!review) return false;
    const event = this.own ? 'COMMENT' : this.local.event;
    return this.act('submit', async () => {
      const result = await store.submitReview(review.id, event, this.summary, force);
      this.#locals[review.id]!.summary = '';
      this.#locals[review.id]!.event = 'COMMENT';
      this.sync = { state: 'idle', error: null };
      const count = result.inline + result.inReviewText;
      store.toast('info', `${event === 'APPROVE' ? 'Approved' : event === 'REQUEST_CHANGES' ? 'Changes requested' : 'Review submitted'}${count ? ` with ${count} comment${count === 1 ? '' : 's'}` : ''}.`);
      void this.loadThreads();
      void this.poll();
    }, undefined, true);
  }

  // ---------- AI reviews ----------

  /** The findings and comments a push touched: what a quick re-check looks at again. */
  readonly affected = $derived.by(() => {
    const focus = { findings: [] as Array<{ id: string; runId?: string }>, drafts: [] as string[], posted: [] as string[] };
    const news = this.freshness;
    if (!news) return { focus, count: 0 };
    for (const finding of this.findings) {
      const standing = this.standings.get(finding.id);
      if (standing !== 'dismissed' && this.freshnessOf(finding) !== 'current') focus.findings.push({ id: finding.id, runId: this.run?.id });
    }
    for (const draft of store.drafts) if (!draft.findingId && !draft.inReplyTo && (news.drafts[draft.id] ?? 'current') !== 'current') focus.drafts.push(draft.id);
    return { focus, count: focus.findings.length + focus.drafts.length };
  });

  async start(kind: 'single' | 'complex' | 'affected', configuration: ReviewConfiguration, options: { withoutCriteria?: boolean; refreshCriteria?: boolean } = {}): Promise<boolean> {
    const id = this.review?.id;
    if (!id) return false;
    const focus = kind === 'affected' ? this.affected.focus : undefined;
    return this.act('start', async () => {
      try {
        await store.startReview(id, kind === 'complex' ? 'complex' : 'single', focus, configuration, options);
      } catch (error) {
        // Jira could not be read: the review waits for the user to try again or go on without the criteria (ADR-0065).
        if (!(error instanceof ApiError) || error.code !== 'criteria-missing') throw error;
        this.missing = { ...this.missing, [id]: { kind, configuration, criteria: error.details as ReviewCriteria | undefined, message: error.message } };
        return;
      }
      delete this.missing[id];
      this.#locals[id]!.runId = null;
      this.chatId = null;
    });
  }

  /** Reviews that were refused because the acceptance criteria of their Jira item could not be read, with what to start once the user decides. */
  missing = $state<Record<string, { kind: 'single' | 'complex' | 'affected'; configuration: ReviewConfiguration; criteria?: ReviewCriteria; message: string }>>({});

  dismissMissing(id: string): void {
    delete this.missing[id];
  }

  /** Reads Jira again, or goes on without the criteria when the user says so. */
  async decideCriteria(id: string, withoutCriteria: boolean): Promise<boolean> {
    const held = this.missing[id];
    if (!held || this.review?.id !== id) return false;
    return this.start(held.kind, held.configuration, withoutCriteria ? { withoutCriteria: true } : { refreshCriteria: true });
  }

  // ---------- Review all with AI ----------

  /** The newest group of a Jira item. */
  groupFor(key: string): ReviewGroup | null {
    return store.reviewGroups.filter((group) => group.key === key).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  }

  /** The Jira item whose group the page shows instead of a pull request. */
  groupKey = $state<string | null>(null);

  showGroup(key: string): void {
    this.groupKey = key;
  }

  /** Starts the group of a Jira item (or, after a notice, retries it or goes on without the criteria) and shows it. */
  async reviewAll(key: string, configuration: ReviewConfiguration, options: { kind?: 'single' | 'complex'; withoutCriteria?: boolean; refreshCriteria?: boolean } = {}): Promise<boolean> {
    const ok = await this.act(`group:${key}`, () => store.startReviewGroup(key, { kind: options.kind ?? 'single', configuration, ...(options.withoutCriteria ? { withoutCriteria: true } : {}), ...(options.refreshCriteria ? { refreshCriteria: true } : {}) }));
    if (ok) this.groupKey = key;
    return ok;
  }

  groupAction(group: ReviewGroup, action: 'stop' | 'resume' | 'remove'): Promise<boolean> {
    return this.act(`group:${group.id}`, async () => {
      if (action === 'stop') await store.stopReviewGroup(group.id);
      else if (action === 'resume') await store.resumeReviewGroup(group.id);
      else await store.removeReviewGroup(group.id);
    });
  }

  runAction(run: ReviewRun, action: 'stop' | 'resume' | 'discard'): Promise<boolean> {
    return this.act(`run:${run.id}`, () => (action === 'stop' ? store.stopReview(run.reviewId, run.id)
      : action === 'resume' ? store.resumeReview(run.reviewId, run.id) : store.discardReviewRun(run.reviewId, run.id)));
  }

  // ---------- the conversation ----------

  /** Puts quotes in the chat's message box, unsent, and shows the chat with the cursor in that box. */
  #ask(...quotes: string[]): void {
    const session = this.chatSession;
    if (session && store.quoteInto(session.id, session.scopeId, quotes) < quotes.length) store.toast('error', 'A message holds at most 10 quotes. Send it, or remove one.');
    else if (!session) this.pendingQuotes = [...this.pendingQuotes.filter((item) => !quotes.includes(item)), ...quotes].slice(-10);
    this.showTab('chat');
    void this.#focusChat();
  }

  /** The box is drawn after the tab, and a session's only once that session is open. */
  async #focusChat(): Promise<void> {
    for (let tries = 0; tries < 40 && this.tab === 'chat'; tries += 1) {
      await tick();
      const box = document.querySelector<HTMLElement>('.rv-chat [data-prompt-editor], .rv-chat textarea');
      if (box) return box.focus();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  /** What was selected in the files, one quote per file. */
  quoteSelection(quotes: string[]): void {
    if (quotes.length) this.#ask(...quotes);
  }

  /** Quotes waiting for the first question, when no session exists yet. */
  pendingQuotes = $state<string[]>([]);

  askFinding(finding: Finding): void { this.#ask(findingQuote(finding, this.textOf(finding), this.run?.headSha)); }

  askThread(thread: ReviewThread): void {
    this.#ask(threadQuote(thread, (index) => {
      const post = index ? thread.replies[index - 1]! : thread;
      return this.person(post.author, post.authorName);
    }, this.review?.headSha));
  }

  askLines(path: string, from: number, to: number, code: string): void {
    this.#ask(`${linesRef(path, from, to, this.review?.headSha)}\n\n${code}`);
  }

  async startChat(message: string, configuration: ReviewConfiguration): Promise<boolean> {
    const id = this.review?.id;
    if (!id) return false;
    return this.act('chat', async () => {
      const { sessionId } = await api.post<{ sessionId: string }>(`/api/reviews/${id}/chat`, { message, quotes: this.pendingQuotes, configuration });
      this.pendingQuotes = [];
      await store.refreshState();
      await store.loadReviews();
      this.chatId = sessionId;
    }, undefined, true);
  }

  // ---------- the list ----------

  async remove(review: Review): Promise<void> {
    await this.act(`remove:${review.id}`, async () => {
      await api.del(`/api/reviews/${review.id}`);
      if (this.#loaded === review.id) {
        this.#loaded = null;
        store.reviewId = null;
      }
      delete this.#locals[review.id];
      this.listed = this.listed.filter((item) => item !== review.id);
      await store.loadReviews();
    });
  }
}

export const desk = new ReviewDesk();
