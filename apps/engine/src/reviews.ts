import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type {
  AddressedCheck,
  AddressedStatus,
  AddressedVerdict,
  DiffFile,
  FileOrder,
  Finding,
  FindingSnippet,
  PostedReviewComment,
  Review,
  ReviewCommentDraft,
  ReviewJiraImport,
  ReviewConfiguration,
  ReviewCriteria,
  ReviewFile,
  ReviewFocusItem,
  ReviewFreshness,
  ReviewItemFreshness,
  ReviewRun,
  ReviewRunSlot,
  ReviewRoleConfiguration,
  ReviewThread,
  Scope,
  SessionState,
} from '@howlness/protocol';
import { modelBelongsTo } from '@howlness/protocol';
import { paths, shortId } from './paths.js';
import { readJson, writeJson } from './store.js';
import type { ScopeStore } from './scopes.js';
import type { SessionHost } from './sessions.js';
import * as github from './github.js';
import { exec } from './exec.js';
import { openTarget } from './open-target.js';
import { jiraKeyFromInput } from './jira-key.js';
import { criteriaBlock, criteriaNotice, readCriteria, reviewJiraKeys, skipMissing, type ReviewCriteriaSource } from './review-criteria.js';
import { createHash } from 'node:crypto';
import { ORDER_FILE_LIMIT, isCode as isOrderCode, readingOrder, type OrderInput } from './reviewOrder.js';
import { commentMarkKeys } from './prCommentRules.js';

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
  /** Marks made on a PR's comments before that PR has a stored review, keyed by `host/repo#number`. */
  prMarks?: Record<string, Record<string, AddressedVerdict>>;
}

const prMarkKey = (host: string, repo: string, number: number) => `${host.toLowerCase()}/${repo.toLowerCase()}#${number}`;

/** What the review store needs from GitHub; tests give it a fake so nothing reaches GitHub. */
export type ReviewGithub = Pick<typeof github,
  'prView' | 'prDiff' | 'prReviewComments' | 'reviewInlineComments' | 'submitReview' | 'replyToComment' | 'viewerLogin' | 'userName'
  | 'compareCommits' | 'postReviewComment' | 'postIssueComment' | 'listPullRequests'> & Partial<Pick<typeof github,
  'fileAtCommit' | 'filesAtCommit' | 'createPendingReview' | 'pendingReview' | 'updatePendingReview' | 'editPendingComment' | 'addPendingComment' | 'addPendingReply' | 'removePendingComment' | 'submitPendingReview'>>;

/** What the review store needs from the session host. */
export interface ReviewSessionPort {
  start(input: {
    scope: Scope;
    cwd: string;
    title: string;
    prompt: string;
    presetId: string;
    /** A review's session names its review; the session that compares a group's pull requests names the group. */
    reviewId?: string;
    groupId?: string;
    skills: string[];
    quotes?: string[];
    configuration?: ReviewConfiguration;
  }): Promise<string>;
  /** Sends a follow-up prompt to an existing session (resuming an interrupted run). */
  resume(sessionId: string, prompt: string): Promise<void>;
  state(sessionId: string): SessionState | null;
  /** Last failed tool or session error, for explaining an incomplete review. */
  lastFailure?(sessionId: string): string | null;
  stop(sessionId: string): Promise<void>;
}

export function reviewSessionPort(sessions: SessionHost): ReviewSessionPort {
  return {
    async start(input) {
      const { configuration, ...request } = input;
      // A stored run or group keeps the configuration it was made with, while the user may have moved the app to
      // another backend since. A new review session always starts on the active backend; only a model (and a Copilot
      // context tier) that belongs to that backend survives.
      const active = sessions.activeBackend();
      const model = configuration?.model && modelBelongsTo(configuration.model, active) ? configuration.model : undefined;
      const contextTier = active === 'copilot' ? configuration?.contextTier : undefined;
      const created = await sessions.create({
        ...request, kind: 'review', approvals: 'all',
        presetId: configuration?.presetId ?? request.presetId,
        backend: active,
        ...(model ? { model } : {}),
        ...(configuration?.thinking ? { thinking: configuration.thinking } : {}),
        ...(contextTier ? { contextTier } : {}),
      });
      return created.record.id;
    },
    async resume(sessionId, prompt) {
      await sessions.message(sessionId, prompt, [], { mode: 'now', from: 'review' });
    },
    state(sessionId) {
      const record = sessions.record(sessionId);
      return record ? sessions.summary(record).state : null;
    },
    lastFailure(sessionId) {
      if (!sessions.record(sessionId)) return null;
      const failure = [...sessions.chat(sessionId).items].reverse().find((item) =>
        item.kind === 'error' || (item.kind === 'tool' && item.ok === false && item.resultText?.trim()));
      const text = failure?.kind === 'tool' ? failure.resultText : failure?.kind === 'error' ? failure.text : null;
      return text?.trim().slice(0, 600) || null;
    },
    stop: (sessionId) => sessions.abort(sessionId),
  };
}

/** Called with a finished run's findings; answers the ids to drop. */
export type ReviewFindingsHook = (input: { title: string; findings: Finding[]; sessionId: string | null }) => Promise<string[]>;

/** Finds the open pull requests of a Jira key across the configured GitHub hosts. */
export type ReviewJiraSearch = (key: string) => Promise<{
  prs: Array<{ host: string; repo: string; number: number }>;
  notes: string[];
}>;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const MAX_RUNS = 10;
const MAX_CHECKS = 10;
const MAX_POSTED = 300;
const MAX_SUBMISSIONS = 20;
const ADDRESSED: AddressedStatus[] = ['addressed', 'not-addressed'];
/** Marks saved, or written by a check, before there were only two. */
const RETIRED_MARKS = ['partial', 'unclear'];
const ACTIVE_RUN = new Set<ReviewRun['state']>(['queued', 'running']);
const now = () => new Date().toISOString();
const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : 'unknown');
const validRemote = (host: string, repo: string) =>
  /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d+)?$/i.test(host)
  && !host.includes('..')
  && /^[\w.-]+\/[\w.-]+$/.test(repo)
  && repo.split('/').every((part) => part !== '.' && part !== '..');

export class ReviewStore {
  #scopes: Pick<ScopeStore, 'get' | 'add' | 'ensureCwd' | 'folderForRepo'>;
  #sessions: ReviewSessionPort;
  #github: ReviewGithub;
  #pollMs: number;
  #data: ReviewsFile;
  /** Compare results by `<base>...<head>`: a commit range never changes, so they are read once. */
  #compared = new Map<string, github.GhCompareFile[]>();
  /** Runs this process is executing; `stop` asks the loop to end. */
  #active = new Map<string, { stop: boolean }>();
  /** Set on shutdown: loops let go without writing, so the next start sees the runs as interrupted. */
  #closed = false;
  /** The last queued GitHub write of each review's pending draft: they run one at a time, in order. */
  #draftWrites = new Map<string, Promise<unknown>>();
  /** Files read for the lines a diff leaves out, by `<repo>:<sha>:<path>`: a commit never changes. */
  #files = new Map<string, ReviewFile>();
  /** Reading orders by head commit and file list (ADR-0059), worked out once each. */
  #orders = new Map<string, Promise<Map<string, FileOrder> | null>>();
  #orderWaitMs: number;
  /** The review-finding agentic hooks: the ids of findings to drop (features/hooks). */
  #onFindings: ReviewFindingsHook | null;
  /** The Jira key search across the configured GitHub hosts (PR Reviews' Jira PBI add mode). */
  #searchJira: ReviewJiraSearch | null;
  /** Reads a Jira issue's acceptance criteria; without it reviews run as before, with no criteria (tests). */
  #criteria: ReviewCriteriaSource | null;

  constructor(
    scopes: Pick<ScopeStore, 'get' | 'add' | 'ensureCwd' | 'folderForRepo'>,
    sessions: ReviewSessionPort,
    options: { github?: ReviewGithub; pollMs?: number; onFindings?: ReviewFindingsHook; searchJira?: ReviewJiraSearch; orderWaitMs?: number; criteria?: ReviewCriteriaSource } = {},
  ) {
    this.#scopes = scopes;
    this.#sessions = sessions;
    this.#orderWaitMs = options.orderWaitMs ?? 10_000;
    this.#onFindings = options.onFindings ?? null;
    this.#searchJira = options.searchJira ?? null;
    this.#criteria = options.criteria ?? null;
    this.#github = options.github ?? github;
    this.#pollMs = options.pollMs ?? 1000;
    this.#data = readJson<ReviewsFile>(paths.reviewsIndex(), { reviews: [], drafts: [] });
    for (const review of this.#data.reviews) normalize(review);
    for (const marks of Object.values(this.#data.prMarks ?? {})) {
      for (const verdict of Object.values(marks)) if (verdict && RETIRED_MARKS.includes(verdict.status)) verdict.status = 'not-addressed';
    }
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

  async pullRequests(host: string, repo: string) {
    if (!validRemote(host, repo)) throw fail('Choose a valid repository');
    return this.#github.listPullRequests({ host, repo });
  }

  async add(input: { url?: string; host?: string; repo?: string; number?: number }): Promise<Review> {
    const ref = input.url && /^https?:\/\/[\w.-]+(?::\d+)?\/[\w.-]+\/[\w.-]+\/pull\/\d+\/?(?:[?#].*)?$/i.test(input.url.trim())
      ? github.parsePrReference(input.url) : null;
    if (input.url && !ref) throw fail('Give a pull request link like https://host/owner/name/pull/12');
    const host = (ref?.host ?? input.host ?? '').toLowerCase();
    const repo = ref?.repo ?? input.repo ?? '';
    const number = ref?.number ?? input.number ?? 0;
    if (!validRemote(host, repo) || !Number.isSafeInteger(number) || number < 1) {
      throw fail('Give a pull request link like https://host/owner/name/pull/12');
    }
    if (this.#data.reviews.some((item) => item.host.toLowerCase() === host && item.repo.toLowerCase() === repo.toLowerCase() && item.number === number)) {
      throw fail('That pull request is already in the list', 409);
    }
    const pr = await this.#github.prView({ host, repo, number });
    return this.#createReview({ host, repo, number }, pr);
  }

  /**
   * Finds the open pull requests of a Jira issue across every configured GitHub host and adds the ones not in the
   * list yet, recording the searched key on each review so a pull request that only mentions the key in its body or
   * head branch still sits under that key's group.
   */
  async addByJira(input: string): Promise<ReviewJiraImport> {
    const key = jiraKeyFromInput(input);
    if (!key) throw fail('Give a Jira issue link like https://jira.example.com/browse/PROJ-12 or its key like PROJ-12');
    if (!this.#searchJira) throw fail('Jira search is not available.', 503);
    const found = await this.#searchJira(key);
    const added: Review[] = [];
    const alreadyPresent: Review[] = [];
    const notes = [...found.notes];
    const seen = new Set<string>();
    for (const hit of found.prs) {
      const host = String(hit?.host ?? '').toLowerCase();
      const repo = String(hit?.repo ?? '');
      const number = Number(hit?.number);
      if (!validRemote(host, repo) || !Number.isSafeInteger(number) || number < 1) continue;
      const id = `${host}/${repo.toLowerCase()}#${number}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const existing = this.#data.reviews.find((item) =>
        item.host.toLowerCase() === host && item.repo.toLowerCase() === repo.toLowerCase() && item.number === number);
      if (existing) {
        if (this.#recordJiraKey(existing, key)) this.#save();
        alreadyPresent.push(existing);
        continue;
      }
      let pr: github.GhPr;
      try {
        pr = await this.#github.prView({ host, repo, number });
      } catch (error) {
        notes.push(`${host}/${repo}#${number}: ${github.ghErrorLine(error)}`);
        continue;
      }
      // A pull request that closed between the search and this read is no longer one to add.
      if (pr.state && pr.state.toUpperCase() !== 'OPEN') continue;
      added.push(await this.#createReview({ host, repo, number }, pr, [key]));
    }
    return { key, added, alreadyPresent, notes };
  }

  /** Keeps a searched key on a review; returns whether the list changed. */
  #recordJiraKey(review: StoredReview, key: string): boolean {
    const keys = review.jiraKeys ?? [];
    if (keys.includes(key)) return false;
    review.jiraKeys = [...keys, key];
    return true;
  }

  /** Stores one review under its repository's folder workspace when one exists, else its repo scope. */
  async #createReview(target: { host: string; repo: string; number: number }, pr: github.GhPr, jiraKeys?: string[]): Promise<StoredReview> {
    const { host, repo, number } = target;
    const scope = (await this.#scopes.folderForRepo(host, repo)) ?? this.#scopes.add({ kind: 'repo', host, repo });
    const review: StoredReview = normalize({
      id: shortId('rev'),
      scopeId: scope.id,
      host,
      repo,
      number,
      title: pr.title,
      url: pr.url,
      headSha: pr.headRefOid ?? null,
      headRef: pr.headRefName ?? null,
      createdAt: now(),
      runs: [],
      ...(jiraKeys?.length ? { jiraKeys } : {}),
    } as Review & { scopeId: string });
    const pending = this.#data.prMarks?.[prMarkKey(host, repo, number)];
    if (pending) {
      for (const [commentId, verdict] of Object.entries(pending)) review.threadStatus[commentId] ??= verdict;
      delete this.#data.prMarks![prMarkKey(host, repo, number)];
      if (!Object.keys(this.#data.prMarks!).length) delete this.#data.prMarks;
    }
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
    const files = await this.#github.prDiff(ref(review));
    const order = await this.#readingOrder(review, files);
    return order?.size ? files.map((file) => (order.has(file.path) ? { ...file, order: order.get(file.path)! } : file)) : files;
  }

  /**
   * The suggested reading order of the diff's files (ADR-0059). It waits up to `orderWaitMs` for the head files; a
   * slower read keeps going and is cached, so this answer has no order (path order) and the next one does.
   */
  async #readingOrder(review: StoredReview, files: readonly DiffFile[]): Promise<Map<string, FileOrder> | null> {
    if (!files.length || files.length > ORDER_FILE_LIMIT) return null;
    const sha = review.headSha ?? (await this.#github.prView(ref(review)).catch(() => null))?.headRefOid ?? null;
    const key = `${review.host}/${review.repo}:${sha}:${createHash('sha1').update(files.map((file) => file.path).join('\n')).digest('hex')}`;
    let pending = this.#orders.get(key);
    if (!pending) {
      pending = this.#workOutOrder(review, sha, files).catch(() => {
        this.#orders.delete(key);
        return null;
      });
      if (this.#orders.size >= 20) this.#orders.delete(this.#orders.keys().next().value!);
      this.#orders.set(key, pending);
    }
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), this.#orderWaitMs); });
    try {
      return await Promise.race([pending, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  async #workOutOrder(review: StoredReview, sha: string | null, files: readonly DiffFile[]): Promise<Map<string, FileOrder>> {
    const inputs: OrderInput[] = files.map((file) => ({ path: file.path, status: patchStatus(file.patch) }));
    // A new file is all in its patch; the others are read at the head commit, code files only.
    for (const input of inputs) if (input.status === 'A') input.content = addedText(files.find((file) => file.path === input.path)!.patch);
    const wanted = inputs.filter((input) => input.content === undefined && input.status !== 'D' && isOrderCode(input.path)).map((input) => input.path);
    if (wanted.length && sha && this.#github.filesAtCommit) {
      const read = await this.#github.filesAtCommit({ host: review.host, repo: review.repo, sha, paths: wanted });
      for (const input of inputs) if (read.has(input.path)) input.content = read.get(input.path);
    }
    return readingOrder(inputs);
  }

  /** The whole new version of one changed file, for the lines the diff leaves out. */
  async file(id: string, filePath: string): Promise<ReviewFile> {
    const review = this.get(id);
    if (!filePath || path.isAbsolute(filePath) || filePath.split(/[\\/]/).includes('..')) throw fail('Choose a file of the pull request.');
    if (!this.#github.fileAtCommit) throw fail('Reading files is not available.', 503);
    const sha = review.headSha ?? (await this.#github.prView(ref(review))).headRefOid;
    if (!sha) throw fail('Could not read the head commit of the pull request.', 502);
    const key = `${review.host}/${review.repo}:${sha}:${filePath}`;
    const hit = this.#files.get(key);
    if (hit) return hit;
    const text = await this.#github.fileAtCommit({ host: review.host, repo: review.repo, path: filePath, sha });
    const value: ReviewFile = { path: filePath, sha, lines: text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') };
    if (this.#files.size >= 60) this.#files.delete(this.#files.keys().next().value!);
    this.#files.set(key, value);
    return value;
  }

  /** Marks a file as viewed with the mark of the patch the user saw, or clears it with `null`. */
  setViewed(id: string, input: { path: string; mark: string | null }): Review {
    const review = this.get(id);
    const filePath = String(input.path ?? '');
    if (!filePath) throw fail('Choose a file of the pull request.');
    const viewed = { ...(review.viewed ?? {}) };
    if (input.mark) viewed[filePath] = String(input.mark).slice(0, 80);
    else delete viewed[filePath];
    review.viewed = viewed;
    this.#save();
    return review;
  }

  /** Sets a finding aside (it will not be raised with the author), or brings it back. */
  setDismissed(id: string, input: { runId: string; findingId: string; dismissed: boolean }): Review {
    const review = this.get(id);
    const run = this.#run(review, String(input.runId ?? ''));
    if (!run.findings?.some((finding) => finding.id === input.findingId)) throw fail('There is no such finding', 404);
    const dismissed = { ...(review.dismissed ?? {}) };
    const key = `${run.id}:${input.findingId}`;
    if (input.dismissed) dismissed[key] = { at: now() };
    else delete dismissed[key];
    review.dismissed = dismissed;
    this.#save();
    return review;
  }

  /**
   * Starts a conversation about the pull request with a first question, for one that has no AI review yet: the agent
   * works in the code at the current head, and the session is listed with the review's own ones.
   */
  async chat(id: string, input: { message: string; quotes?: string[]; configuration?: ReviewConfiguration }): Promise<{ sessionId: string }> {
    const review = this.get(id);
    const message = String(input.message ?? '').trim();
    if (!message) throw fail('Write a question first.');
    const scope = await this.#scopeOf(review);
    if (!scope) throw fail('scope not found', 404);
    const pr = await this.#github.prView(ref(review));
    if (pr?.headRefOid) review.headSha = pr.headRefOid;
    const cwd = await this.#cwdAt(review, scope, review.headSha);
    const sessionId = await this.#sessions.start({
      scope, cwd,
      title: `Discussion · PR #${review.number}`,
      prompt: chatPrompt(review, message),
      presetId: 'code-reviewer',
      reviewId: review.id,
      skills: [],
      ...(input.quotes?.length ? { quotes: input.quotes.map(String).slice(0, 10) } : {}),
      configuration: input.configuration,
    });
    review.chatSessionId = sessionId;
    this.#save();
    return { sessionId };
  }

  async comments(id: string) {
    const review = this.get(id);
    return this.#github.prReviewComments(ref(review));
  }

  async openCode(id: string, target: 'folder' | 'vscode', file?: string, line?: number | null, reviewedSha?: string | null): Promise<{ path: string }> {
    if (target !== 'folder' && target !== 'vscode') throw fail('Choose Explorer or VS Code.');
    const review = this.get(id);
    if (file !== undefined && (target !== 'vscode' || typeof file !== 'string' || !file.trim() || path.isAbsolute(file) || file.split(/[\\/]/).includes('..'))) throw fail('Choose a relative reviewed file path.');
    if (line != null && (!Number.isInteger(line) || line < 1)) throw fail('Choose a positive file line.');
    if (reviewedSha && reviewedSha !== review.headSha && !review.runs.some((run) => run.headSha === reviewedSha)) throw fail('This commit is not in the review history.');
    const scope = await this.#scopeOf(review);
    if (!scope) throw fail('Could not set up the repository for this PR.', 409);
    const sha = reviewedSha ?? (await this.#github.prView(ref(review))).headRefOid;
    if (!sha || !/^[a-f0-9]{40,64}$/i.test(sha)) throw fail('GitHub did not return a valid head commit.');
    const dir = await this.#codeDirectory(review, scope, sha);
    const destination = file ? path.resolve(dir, file) : dir;
    if (!fs.existsSync(destination)) throw fail('This file does not exist at the reviewed commit.', 404);
    const relative = path.relative(dir, fs.realpathSync(destination));
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw fail('The reviewed file must stay inside the checkout.');
    await openTarget(destination, target, file ? line ?? 1 : undefined);
    return { path: dir };
  }

  /**
   * The scope of a review: the folder workspace whose git remote is the reviewed repository when one exists, else the
   * repo scope, added again if it was removed since (idempotent, cloned on first use). A review that was bound to a
   * duplicate repo scope is re-pointed at the folder workspace the next time it is used; the old scope is left alone.
   */
  async #scopeOf(review: StoredReview): Promise<Scope | null> {
    const folder = await this.#scopes.folderForRepo(review.host, review.repo);
    if (folder) {
      if (review.scopeId !== folder.id) {
        review.scopeId = folder.id;
        this.#save();
      }
      return folder;
    }
    const found = this.#scopes.get(review.scopeId);
    if (found && found.kind === 'repo' && found.host === review.host && found.repo === review.repo) return found;
    const scope = this.#scopes.add({ kind: 'repo', host: review.host, repo: review.repo });
    if (scope.id !== review.scopeId) {
      review.scopeId = scope.id;
      this.#save();
    }
    return scope;
  }

  /**
   * Where a session about the pull request works. A folder workspace for this repository is a real checkout too: the
   * reviewed commit is fetched into its own temp worktree, as for an app-owned clone (a folder on another branch or
   * with uncommitted edits is left untouched).
   */
  async #cwdAt(review: StoredReview, scope: Scope, sha: string | null | undefined): Promise<string> {
    const checkout = scope.kind === 'folder'
      ? fs.existsSync(path.join(scope.path, '.git'))
      : scope.kind === 'repo' && scope.host === review.host && scope.repo === review.repo;
    return checkout && sha ? this.#codeDirectory(review, scope, sha) : this.#scopes.ensureCwd(scope);
  }

  async #codeDirectory(review: StoredReview, scope: Scope, sha: string): Promise<string> {
    const cwd = await this.#scopes.ensureCwd(scope);
    // A short path also works for deep Java packages on Windows without long-path support.
    const dir = path.join(os.tmpdir(), 'howlness-review', review.id, sha.slice(0, 12));
    if (!fs.existsSync(path.join(dir, '.git'))) {
      const fetched = await exec('git', ['fetch', 'origin', sha], { cwd, timeoutMs: 90_000 });
      if (fetched.code !== 0) throw fail(fetched.stderr.trim() || 'Could not fetch the reviewed commit.', 502);
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      const configured = await exec('git', ['config', 'core.longpaths', 'true'], { cwd });
      if (configured.code !== 0) throw fail(configured.stderr.trim() || 'Could not enable long paths for the app-owned clone.', 502);
      const added = await exec('git', ['worktree', 'add', '--detach', dir, sha], { cwd, timeoutMs: 90_000 });
      if (added.code !== 0) throw fail(added.stderr.trim() || 'Could not prepare the reviewed code.', 502);
    }
    return dir;
  }

  // ---------- runs ----------

  /**
   * Starts a review. With `focus` it is a targeted re-review: one reviewer looks
   * again only at those findings and comments, at the head as it is now.
   */
  async start(id: string, kind: 'single' | 'complex', focusInput?: FocusInput, configuration?: ReviewConfiguration, options: StartOptions = {}): Promise<ReviewRun> {
    const review = this.get(id);
    if (kind !== 'single' && kind !== 'complex') throw fail('The kind of review must be "single" or "complex"');
    if (configuration) validateConfiguration(configuration);
    const focus = focusInput ? this.#resolveFocus(review, focusInput) : undefined;
    if (focusInput) kind = 'single';
    const scope = await this.#scopeOf(review);
    if (!scope) throw fail('scope not found', 404);
    if (review.runs.some((run) => ACTIVE_RUN.has(run.state))) throw fail('A review of this pull request is already running', 409);
    // Review the head as it is now; a pull request that cannot be read keeps the last known head.
    const pr = await this.#github.prView(ref(review));
    if (pr?.headRefOid) review.headSha = pr.headRefOid;
    if (pr?.title) review.title = pr.title;
    if (pr?.headRefName) review.headRef = pr.headRefName;
    // A targeted re-review looks at set items only; any other review is checked against its Jira item's criteria.
    const criteria = focus ? undefined : await this.#criteriaFor(review, options);
    // Reading Jira took a moment: someone else may have started a run meanwhile.
    if (review.runs.some((run) => ACTIVE_RUN.has(run.state))) throw fail('A review of this pull request is already running', 409);
    const run: ReviewRun = {
      configuration,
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
      ...(focus ? { focus } : {}),
      ...(criteria ? { criteria } : {}),
    };
    review.runs.unshift(run);
    this.#trimRuns(review);
    this.#save();
    this.#drive(review, run);
    return run;
  }

  /**
   * The acceptance criteria a run of this review is checked against: the ones a group already read, else those of the
   * Jira keys of the pull request. When Jira cannot be read the run does not start unless the caller says to go on
   * without them (`withoutCriteria`): the error carries `code: 'criteria-missing'` and what could not be read.
   */
  async #criteriaFor(review: StoredReview, options: StartOptions): Promise<ReviewCriteria | undefined> {
    if (options.criteria) return options.criteria;
    if (!this.#criteria) return undefined;
    const keys = reviewJiraKeys(review);
    if (!keys.length) return undefined;
    const criteria = await readCriteria(keys, this.#criteria, { refresh: options.refreshCriteria });
    if (criteria.status !== 'missing') return criteria;
    if (options.withoutCriteria) return skipMissing(criteria);
    throw Object.assign(fail(criteriaNotice(criteria), 424), { code: 'criteria-missing', details: criteria });
  }

  /** Reads the pull request now: its state, its head, and the newest completed whole review of that same head, if any. */
  async pullState(id: string): Promise<{ open: boolean; headSha: string | null; fresh: ReviewRun | null }> {
    const review = this.get(id);
    const pr = await this.#github.prView(ref(review));
    if (pr?.headRefOid) review.headSha = pr.headRefOid;
    if (pr?.title) review.title = pr.title;
    if (pr?.headRefName) review.headRef = pr.headRefName;
    this.#save();
    return { open: !pr?.state || pr.state === 'OPEN', headSha: review.headSha ?? null, fresh: this.freshRun(id) };
  }

  /** The newest completed whole review whose head is the head the pull request has now. A targeted re-review is partial: it never counts. */
  freshRun(id: string): ReviewRun | null {
    const review = this.get(id);
    const latest = review.runs.find((run) => run.state === 'done' && !run.focus);
    return latest && !!latest.headSha && latest.headSha === review.headSha ? latest : null;
  }

  /** The folder and workspace a review's agents work in, at the head as it is now. */
  async workspace(id: string): Promise<{ scope: Scope; cwd: string }> {
    const review = this.get(id);
    const scope = await this.#scopeOf(review);
    if (!scope) throw fail('scope not found', 404);
    return { scope, cwd: await this.#cwdAt(review, scope, review.headSha) };
  }

  /** Turns the ids a caller picked into what the reviewer is asked to look at again. */
  #resolveFocus(review: StoredReview, input: FocusInput): ReviewFocusItem[] {
    const items: ReviewFocusItem[] = [];
    const seen = new Set<string>();
    const push = (item: ReviewFocusItem) => {
      const key = `${item.kind}:${item.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      items.push(item);
    };
    for (const pick of input.findings ?? []) {
      const run = pick.runId ? review.runs.find((item) => item.id === pick.runId) : review.runs.find((item) => item.state === 'done' && item.findings?.some((f) => f.id === pick.id));
      const finding = run?.findings?.find((item) => item.id === pick.id);
      if (!run || !finding) throw fail(`There is no finding ${pick.id} to look at again`, 404);
      push({ kind: 'finding', id: finding.id, path: finding.file, line: finding.line ?? null, text: finding.problem, sha: run.headSha ?? null });
    }
    for (const id of input.drafts ?? []) {
      const draft = this.#data.drafts.find((item) => item.reviewId === review.id && item.id === id);
      if (!draft) throw fail('There is no such draft', 404);
      push({ kind: 'draft', id: draft.id, path: draft.path, line: draft.line, text: draft.body, sha: draft.sha ?? null });
    }
    for (const id of input.posted ?? []) {
      const posted = review.posted.find((item) => item.id === id);
      if (!posted) throw fail('There is no such posted comment', 404);
      push({ kind: 'posted', id: posted.id, path: posted.path, line: posted.line, text: posted.body, sha: posted.sha });
    }
    if (!items.length) throw fail('Pick at least one finding or comment to review again');
    return items;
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
    if (review.dismissed) review.dismissed = Object.fromEntries(Object.entries(review.dismissed).filter(([key]) => !key.startsWith(`${runId}:`)));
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
    const scope = await this.#scopeOf(review);
    if (!scope) throw new Error('scope not found');
    const cwd = await this.#cwdAt(review, scope, run.headSha);
    run.state = 'running';
    this.#save();
    const slots = run.slots ?? (run.slots = slotsFor(run.kind));
    const reviewers = slots.filter((slot) => slot.slot !== 'judge');

    await Promise.all(reviewers.map((slot) => this.#runSlot(review, run, slot, scope, cwd, control, resuming,
      reviewerPrompt(review, run, slotDir(review.id, run.id, slot.slot), slot.slot, run.focus, dismissedFindings(review)))));
    if (this.#closed) return;
    if (control.stop) return this.#finish(run, 'stopped');

    const judge = slots.find((slot) => slot.slot === 'judge');
    if (judge) {
      const ok = reviewers.filter((slot) => slot.state === 'done');
      if (!ok.length) return this.#finish(run, 'error', run.error ?? 'Both reviewers failed.');
      const inputs = reviewers.map((slot) => ({ label: slot.label, dir: slotDir(review.id, run.id, slot.slot), failed: slot.state !== 'done' }));
      await this.#runSlot(review, run, judge, scope, cwd, control, resuming,
        judgePrompt(review, run, inputs, slotDir(review.id, run.id, 'judge')));
      if (control.stop) return this.#finish(run, 'stopped');
      if (judge.state !== 'done') return this.#finish(run, 'error', run.error ?? 'The judge failed. The reviews of both reviewers are kept.');
      run.judgeSessionId = judge.sessionId;
      const result = readFindings(slotDir(review.id, run.id, 'judge'));
      run.findings = result.findings;
      run.verdict = result.verdict;
      run.summary = result.summary;
    } else {
      const only = reviewers[0]!;
      if (only.state !== 'done') return this.#finish(run, 'error', run.error ?? 'The reviewer failed.');
      const result = readFindings(slotDir(review.id, run.id, only.slot));
      run.findings = result.findings;
      run.verdict = result.verdict;
      run.summary = result.summary;
      if (run.focus) run.resolved = readResolved(slotDir(review.id, run.id, only.slot));
    }
    if (this.#onFindings && run.findings?.length) {
      const sessionId = run.judgeSessionId ?? reviewers.find((slot) => slot.sessionId)?.sessionId ?? null;
      const drop = await this.#onFindings({ title: `${review.repo}#${review.number}`, findings: run.findings, sessionId }).catch(() => [] as string[]);
      if (drop.length) run.findings = run.findings.filter((finding) => !drop.includes(finding.id));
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
        configuration: slotConfiguration(run.configuration, slot.slot),
      });
      if (!run.sessionIds.includes(slot.sessionId)) run.sessionIds.push(slot.sessionId);
      if (slot.slot === 'judge') run.judgeSessionId = slot.sessionId;
    }
    this.#save();
    const final = await this.#waitForIdle(slot.sessionId!, control);
    const outputError = !control.stop ? findingsOutputError(out) : null;
    const verdict = final === 'idle' && !control.stop && !outputError ? readFindings(out).verdict : null;
    slot.state = control.stop ? 'stopped' : final === 'idle' && ['APPROVE', 'APPROVE_WITH_CHANGES', 'REVISE'].includes(verdict ?? '') ? 'done' : 'error';
    if (slot.state === 'error' && !control.stop) {
      const failure = this.#sessions.lastFailure?.(slot.sessionId!);
      const reason = outputError ?? `The ${slot.label} session ended in state ${final ?? 'unknown'} before completing the review.`;
      const detail = failure ? ` Last failed tool: ${failure}` : '';
      const message = `${reason}${detail}`;
      run.error = [run.error, message].filter((entry, index, entries) => !!entry && entries.indexOf(entry) === index).join('\n');
    }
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

  /**
   * Runs one GitHub write of a review's pending draft after the ones before it. The user keeps adding and editing
   * comments while one is on its way: those are local, and the next save picks them up.
   */
  async #draftWrite<T>(reviewId: string, work: () => Promise<T>): Promise<T> {
    const running = (this.#draftWrites.get(reviewId) ?? Promise.resolve()).then(work);
    const settled = running.catch(() => undefined);
    this.#draftWrites.set(reviewId, settled);
    try {
      return await running;
    } finally {
      if (this.#draftWrites.get(reviewId) === settled) this.#draftWrites.delete(reviewId);
    }
  }

  addDraft(reviewId: string, draft: {
    path: string; line: number; startLine?: number | null; body: string; findingId?: string | null; runId?: string | null;
    inReplyTo?: number | null; inReplyToNode?: string | null;
  }): ReviewCommentDraft[] {
    const review = this.get(reviewId);
    const body = String(draft.body ?? '').trim();
    if (!body) throw fail('The comment is empty');
    // A draft belongs to the commit it was written on: the latest reviewed head, else the known head.
    const reviewed = review.runs.find((run) => run.state === 'done')?.headSha ?? null;
    const line = Number.isInteger(draft.line) && draft.line > 0 ? draft.line : 1;
    const value: ReviewCommentDraft = {
      id: shortId('dr'),
      reviewId,
      path: String(draft.path ?? ''),
      line,
      ...(rangeStart(draft.startLine, line) ? { startLine: draft.startLine! } : {}),
      body,
      findingId: draft.findingId ?? null,
      runId: draft.findingId ? draft.runId ?? null : null,
      // A finding was written on the commit its run read; the user's own comment on the head they are looking at.
      sha: (draft.findingId ? review.runs.find((run) => run.id === draft.runId)?.headSha ?? reviewed : null) ?? review.headSha ?? reviewed,
      createdAt: now(),
      ...(Number.isInteger(draft.inReplyTo) && draft.inReplyTo! > 0
        ? { inReplyTo: draft.inReplyTo!, inReplyToNode: draft.inReplyToNode ? String(draft.inReplyToNode) : null }
        : {}),
    };
    this.#data.drafts.push(value);
    this.#save();
    return this.drafts(reviewId);
  }

  removeDraft(reviewId: string, draftId: string): Promise<ReviewCommentDraft[]> {
    return this.#draftWrite(reviewId, () => this.#removeDraft(reviewId, draftId));
  }

  async #removeDraft(reviewId: string, draftId: string): Promise<ReviewCommentDraft[]> {
    const draft = this.drafts(reviewId).find((item) => item.id === draftId);
    if (draft?.ghId) {
      const review = this.get(reviewId);
      if (!review.pendingReview || !this.#github.pendingReview || !this.#github.removePendingComment) throw fail('This comment is saved on GitHub. Remove it there.', 409);
      const pending = await this.#github.pendingReview(ref(review), review.pendingReview.id);
      if (!pending || pending.state !== 'PENDING') throw fail('The review is no longer pending. Keep its published comments.', 409);
      const comments = await this.#github.reviewInlineComments({ ...ref(review), reviewId: pending.id });
      const remote = comments.find((comment) => comment.id === draft.ghId);
      if (!remote || remote.body !== draft.ghBody) throw fail('This comment changed on GitHub. Keep that edit and remove it there.', 409);
      await this.#github.removePendingComment(ref(review), draft.ghId);
    }
    this.#data.drafts = this.#data.drafts.filter((draft) => !(draft.reviewId === reviewId && draft.id === draftId));
    this.#save();
    return this.drafts(reviewId);
  }

  updateDraft(reviewId: string, draftId: string, body: string): ReviewCommentDraft[] {
    const draft = this.drafts(reviewId).find((item) => item.id === draftId);
    if (!draft) throw fail('Draft not found', 404);
    if (typeof body !== 'string' || !body.trim()) throw fail('The comment is empty');
    draft.body = body.trim();
    this.#save();
    return this.drafts(reviewId);
  }

  /** Saves only a pending review. Each successful remote write is persisted before the next. */
  saveDraft(reviewId: string, body: string, force = false): Promise<NonNullable<Review['pendingReview']>> {
    return this.#draftWrite(reviewId, () => this.#saveDraft(reviewId, body, force));
  }

  async #saveDraft(reviewId: string, body: string, force: boolean): Promise<NonNullable<Review['pendingReview']>> {
    const review = this.get(reviewId);
    const text = String(body ?? '').trim();
    // What this save sends: a comment edited meanwhile keeps its newer text, which the next save picks up.
    const drafts = this.drafts(reviewId).map((live) => ({ ...live, live }));
    const saved = (draft: (typeof drafts)[number], ghId: number) => {
      draft.ghId = draft.live.ghId = ghId;
      draft.ghBody = draft.live.ghBody = draft.body;
      this.#save();
    };
    if (!drafts.length && !text && !review.pendingReview) throw fail('Write a summary or add a comment first.');
    const check = await this.headCheck(reviewId);
    if (check.stale && !force) throw fail('The PR has new commits. Read the current diff before saving these comments.', 409);
    const files = await this.diff(reviewId);
    const lines = new Map(files.map((file) => [file.path, commentableLines(file.patch)]));
    // Replies attach to their thread wherever its line is now, so they are neither new threads nor summary text.
    const replies = drafts.filter((draft) => draft.inReplyTo);
    const inline = drafts.filter((draft) => !draft.inReplyTo && isCommentable(lines.get(draft.path), draft));
    const general = drafts.filter((draft) => !draft.inReplyTo && !inline.includes(draft));
    if (replies.some((draft) => !draft.inReplyToNode)) throw fail('A reply is missing its thread. Refresh the conversation, then draft it again.', 409);
    const summary = [text, ...general.map((draft) => `**${draft.path}:${draft.line}**\n\n${draft.body}`)].filter(Boolean).join('\n\n---\n\n');
    const create = this.#github.createPendingReview;
    const read = this.#github.pendingReview;
    const update = this.#github.updatePendingReview;
    const edit = this.#github.editPendingComment;
    const add = this.#github.addPendingComment;
    const addReply = this.#github.addPendingReply;
    if (!create || !read || !update || !edit || !add) throw fail('Pending GitHub reviews are not available.', 503);
    if (replies.length && !addReply) throw fail('Replies cannot be saved in a pending review here. Post them now instead.', 503);
    const saveReplies = async (nodeId: string, existing: github.GhReviewComment[]) => {
      for (const draft of replies) {
        if (draft.ghId) continue;
        const found = existing.find((comment) => comment.in_reply_to_id === draft.inReplyTo && comment.body === draft.body && !drafts.some((item) => item.ghId === comment.id));
        saved(draft, found?.id ?? await addReply!(ref(review), nodeId, draft.inReplyToNode!, draft.body));
      }
    };
    if (!review.pendingReview) {
      const result = await create(ref(review), { body: summary, commitId: check.headSha, comments: inline.map(({ live: _live, ...draft }) => draft) });
      review.pendingReview = { id: result.id, nodeId: result.node_id, url: result.html_url, body: summary, summary: text };
      this.#save();
      const comments = await this.#github.reviewInlineComments({ ...ref(review), reviewId: result.id });
      const used = new Set<number>();
      for (const draft of inline) {
        const match = comments.find((comment) => !used.has(comment.id) && comment.path === draft.path && comment.body === draft.body && commentLineInDiff(comment, files.find((file) => file.path === draft.path)?.patch ?? '') === draft.line);
        if (!match) throw fail('GitHub saved the review but its comments could not be matched. Open the draft on GitHub before retrying.', 409);
        used.add(match.id);
        saved(draft, match.id);
      }
      await saveReplies(result.node_id, comments);
      return review.pendingReview;
    }
    const pending = review.pendingReview;
    const remote = await read(ref(review), pending.id);
    if (!remote || remote.state !== 'PENDING') {
      review.pendingReview = null;
      this.#data.drafts = this.#data.drafts.filter((draft) =>
        draft.reviewId !== reviewId || !remote || !draft.ghId || draft.body !== draft.ghBody);
      for (const draft of this.drafts(reviewId)) {
        delete draft.ghId;
        delete draft.ghBody;
      }
      this.#save();
      throw fail(remote
        ? 'This review was submitted on GitHub. Published drafts were removed; unsaved edits are kept locally. Refresh before saving a new review.'
        : 'This review was discarded on GitHub. Your local drafts are kept. Refresh and save again to create a new pending review.', 409);
    }
    if (general.some((draft) => draft.ghId)) throw fail('A saved inline comment is no longer in the current diff. Remove it and draft it again to avoid posting it twice.', 409);
    if ((remote.body ?? '') !== pending.body) throw fail('The draft summary changed on GitHub. Keep that edit and finish the review there.', 409);
    const comments = await this.#github.reviewInlineComments({ ...ref(review), reviewId: pending.id });
    for (const draft of replies.filter((item) => item.ghId)) {
      const remoteComment = comments.find((comment) => comment.id === draft.ghId);
      if (!remoteComment || remoteComment.body !== draft.ghBody) throw fail('A saved reply changed on GitHub. Finish that draft there to preserve your edits.', 409);
      if (draft.body !== draft.ghBody) {
        await edit(ref(review), draft.ghId!, draft.body);
        saved(draft, draft.ghId!);
      }
    }
    await saveReplies(pending.nodeId, comments);
    for (const draft of inline) {
      if (!draft.ghId) {
        // Recover a write whose response was lost, rather than duplicating it.
        const existing = comments.find((comment) => comment.path === draft.path && comment.body === draft.body && commentLineInDiff(comment, files.find((file) => file.path === draft.path)?.patch ?? '') === draft.line && !drafts.some((item) => item.ghId === comment.id));
        const { live: _live, ...comment } = draft;
        saved(draft, existing?.id ?? await add(ref(review), pending.nodeId, comment));
      } else {
        const remoteComment = comments.find((comment) => comment.id === draft.ghId);
        if (!remoteComment || remoteComment.body !== draft.ghBody) throw fail('A saved comment changed on GitHub. Finish that draft there to preserve your edits.', 409);
        if (draft.body !== draft.ghBody) {
          await edit(ref(review), draft.ghId, draft.body);
          saved(draft, draft.ghId);
        }
      }
    }
    // GitHub refuses to give a body to a pending review that has none, or to empty one. The text is kept here until the
    // review is submitted, which sends it whole.
    if (summary !== pending.body && summary && pending.body) {
      await update(ref(review), pending.id, summary);
      pending.body = summary;
      this.#save();
    }
    pending.summary = text;
    this.#save();
    return pending;
  }

  /**
   * Reads the pull request's head now and says which drafts a push may have moved: written on an older commit, on a
   * file that changed since. A comment on a file no later commit touched still points at the same line.
   */
  async headCheck(reviewId: string): Promise<{ headSha: string | null; stale: number; from: string | null; reviewedSha: string | null }> {
    const review = this.get(reviewId);
    const pr = await this.#github.prView(ref(review));
    const head = pr.headRefOid ?? review.headSha ?? null;
    const prChanged = (!!head && head !== review.headSha)
      || (!!pr.title && pr.title !== review.title)
      || (!!pr.headRefName && pr.headRefName !== review.headRef);
    if (head && head !== review.headSha) review.headSha = head;
    if (pr.title) review.title = pr.title;
    if (pr.headRefName) review.headRef = pr.headRefName;
    if (prChanged) this.#save();
    const older = this.drafts(reviewId).filter((draft) => draft.sha && head && draft.sha !== head);
    const stale: ReviewCommentDraft[] = [];
    for (const draft of older) {
      const files = await this.#compare(review, draft.sha!, head!).catch(() => null);
      if (!files || itemFreshness(files, draft.path, draft.line, draft.startLine ?? null) !== 'current') stale.push(draft);
    }
    const reviewedSha = review.runs.find((run) => run.state === 'done')?.headSha ?? null;
    return { headSha: head, stale: stale.length, from: stale[0]?.sha ?? null, reviewedSha };
  }

  /**
   * Posts the drafts as one review. Drafts on lines outside the diff cannot be
   * inline comments, so they go into the review text. When the head moved since
   * a draft was written, it refuses unless `force` is set (the UI confirms first).
   */
  submit(reviewId: string, input: { event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'; body?: string; force?: boolean }): Promise<{ url?: string; inline: number; inReviewText: number }> {
    return this.#draftWrite(reviewId, () => this.#submit(reviewId, input));
  }

  async #submit(reviewId: string, input: { event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'; body?: string; force?: boolean }): Promise<{ url?: string; inline: number; inReviewText: number }> {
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
    const files = await this.#github.prDiff(ref(review));
    const commentable = files ? new Map(files.map((file) => [file.path, commentableLines(file.patch)])) : null;
    const hasReplies = drafts.some((draft) => draft.inReplyTo);
    const inline = drafts.filter((draft) => !draft.inReplyTo && (!commentable || isCommentable(commentable.get(draft.path), draft)));
    const general = drafts.filter((draft) => !draft.inReplyTo && !inline.includes(draft));
    const generalText = general.map((draft) => `${draft.path ? `**${draft.path}:${draft.line}**\n\n` : ''}${draft.body}`);
    const reviewBody = [text, ...generalText].filter(Boolean).join('\n\n---\n\n') || (input.event === 'REQUEST_CHANGES' ? 'Changes requested.' : '');
    // A reply can only be published through a pending review, so drafts with replies always go through one.
    const pending = review.pendingReview || hasReplies ? await this.#saveDraft(reviewId, text, !!input.force) : null;
    const result = pending && this.#github.submitPendingReview
      ? await this.#github.submitPendingReview(ref(review), pending.id, input.event, reviewBody)
      : await this.#github.submitReview({
      ...ref(review),
      submission: {
        event: input.event,
        body: reviewBody,
        commitId: head,
        comments: inline.map((draft) => ({ path: draft.path, line: draft.line, startLine: draft.startLine ?? null, body: draft.body })),
      },
    });
    review.pendingReview = null;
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
        id: draft.id, path: draft.path, line: draft.line, startLine: draft.startLine ?? null, body: draft.body, findingId: draft.findingId ?? null, runId: draft.runId ?? null,
        sha: head, postedAt: at, ghReviewId: result.id ?? null, ghId: match?.id ?? null,
        url: match?.html_url ?? result.html_url ?? null, addressed: null,
      });
    }
    for (const draft of general) {
      review.posted.push({
        id: draft.id, path: draft.path, line: draft.line, body: draft.body, findingId: draft.findingId ?? null, runId: draft.runId ?? null,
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
    // Only what was sent: a comment written while the review was on its way stays a draft.
    const sent = new Set(drafts.map((draft) => draft.id));
    this.#data.drafts = this.#data.drafts.filter((draft) => !sent.has(draft.id));
    this.#save();
    return { url: result.html_url, inline: inline.length, inReviewText: general.length };
  }

  /**
   * Posts one comment now, in the user's name, outside a review. A line inside the
   * diff becomes an inline comment (a range when `startLine` is set); another line
   * goes into a general comment on the pull request. When the head moved since the
   * comment was written it refuses unless `force` is set (the UI confirms first).
   */
  async postComment(reviewId: string, input: {
    path: string; line: number; startLine?: number | null; body: string; findingId?: string | null; runId?: string | null; draftId?: string | null; force?: boolean;
  }): Promise<PostedReviewComment> {
    const review = this.get(reviewId);
    const body = String(input.body ?? '').trim();
    if (!body) throw fail('The comment is empty');
    const filePath = String(input.path ?? '');
    const line = Number.isInteger(input.line) && input.line > 0 ? input.line : 0;
    if (filePath && !line) throw fail('A comment on a file needs a line');
    const startLine = rangeStart(input.startLine, line) ? input.startLine! : null;
    const draft = input.draftId ? this.#data.drafts.find((item) => item.reviewId === reviewId && item.id === input.draftId) : undefined;
    if (input.draftId && !draft) throw fail('There is no such draft', 404);
    if (draft?.ghId) throw fail('This comment is part of your pending GitHub review. Submit that review, rather than posting the comment twice.', 409);
    const findingId = input.findingId ?? draft?.findingId ?? null;
    const runId = findingId ? input.runId ?? draft?.runId ?? null : null;
    if (findingId && review.posted.some((item) => item.findingId === findingId && item.path === filePath && item.line === (line || null) && (!item.runId || !runId || item.runId === runId))) {
      throw fail('This finding was already posted from here.', 409);
    }
    // Which commit the text was written for: the draft's, else the run the finding came from.
    const writtenOn = draft?.sha
      ?? (findingId ? review.runs.find((run) => run.state === 'done' && (!runId || run.id === runId) && run.findings?.some((f) => f.id === findingId))?.headSha : null)
      ?? null;
    const head = (await this.headCheck(reviewId)).headSha;
    if (!head) throw fail('Could not read the head commit of the pull request.', 502);
    if (writtenOn && writtenOn !== head && !input.force) {
      throw fail(`The pull request has new commits since this comment was written (${short(writtenOn)} → ${short(head)}), so its line may have moved. Look at the diff again, or post anyway.`, 409);
    }
    const files = await this.#github.prDiff(ref(review)).catch(() => null);
    const lines = files?.find((file) => file.path === filePath);
    const inline = !!filePath && !!lines && isCommentable(commentableLines(lines.patch), { line, startLine });
    const at = now();
    let ghId: number | null = null;
    let url: string | null = null;
    if (inline) {
      const result = await this.#github.postReviewComment({ ...ref(review), comment: { path: filePath, line, startLine, body, commitId: head } });
      ghId = result.id ?? null;
      url = result.html_url ?? null;
    } else {
      const text = `${filePath ? `**${filePath}${line ? `:${line}` : ''}**\n\n` : ''}${body}`;
      const result = await this.#github.postIssueComment({ ...ref(review), body: text });
      url = result?.html_url ?? null;
    }
    const posted: PostedReviewComment = {
      id: draft?.id ?? shortId('dr'), path: filePath, line: line || null, startLine, body, findingId, runId, sha: head, postedAt: at,
      ghReviewId: null, ghId, url: url ?? review.url, ...(inline ? {} : { inReviewText: true }), addressed: null,
    };
    review.posted.push(posted);
    review.posted = review.posted.slice(-MAX_POSTED);
    if (draft) this.#data.drafts = this.#data.drafts.filter((item) => item !== draft);
    this.#save();
    return posted;
  }

  /**
   * Reads the pull request's head and says which findings, drafts and posted comments
   * no longer match it: their file changed after the commit they were written on
   * (`shifted`: the line may have moved) or the lines they point at did (`invalidated`).
   */
  async freshness(reviewId: string): Promise<ReviewFreshness> {
    const review = this.get(reviewId);
    const pr = await this.#github.prView(ref(review));
    const head = pr.headRefOid ?? review.headSha ?? null;
    const prChanged = (!!head && head !== review.headSha)
      || (!!pr.title && pr.title !== review.title)
      || (!!pr.headRefName && pr.headRefName !== review.headRef);
    if (head && head !== review.headSha) review.headSha = head;
    if (pr.title) review.title = pr.title;
    if (pr.headRefName) review.headRef = pr.headRefName;
    if (prChanged) this.#save();
    const reviewedSha = review.runs.find((run) => run.state === 'done')?.headSha ?? null;
    const result: ReviewFreshness = {
      pr: github.reviewPrDetails(pr),
      headSha: head, reviewedSha, checkedAt: now(), moved: !!head && !!reviewedSha && head !== reviewedSha,
      findings: {}, drafts: {}, posted: {}, changedFiles: [], error: null,
    };
    if (!head) return result;
    const bases = new Set<string>();
    const note = (sha: string | null | undefined) => { if (sha && sha !== head) bases.add(sha); };
    for (const run of review.runs) if (run.state === 'done') note(run.headSha);
    for (const draft of this.drafts(reviewId)) note(draft.sha);
    for (const item of review.posted) note(item.sha);
    const compared = new Map<string, github.GhCompareFile[] | null>();
    const errors: string[] = [];
    await Promise.all([...bases].map(async (base) => {
      try {
        compared.set(base, await this.#compare(review, base, head));
      } catch (error) {
        compared.set(base, null);
        errors.push(`${short(base)}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }));
    const changed = new Set<string>();
    for (const files of compared.values()) for (const file of files ?? []) changed.add(file.filename);
    result.changedFiles = [...changed].sort();
    if (errors.length) result.error = `Could not compare ${errors.join('; ')}`;
    const judge = (sha: string | null | undefined, file: string, line: number | null | undefined, startLine?: number | null): ReviewItemFreshness => {
      if (!sha || sha === head || !file) return 'current';
      const files = compared.get(sha);
      if (files === undefined) return 'current';
      // The history could not be compared (a force push, say): the line may be anywhere.
      if (files === null) return 'shifted';
      return itemFreshness(files, file, line ?? null, startLine ?? null);
    };
    for (const run of review.runs) {
      if (run.state !== 'done') continue;
      for (const finding of run.findings ?? []) {
        const state = judge(run.headSha, finding.file, finding.line, finding.startLine);
        if (state !== 'current') result.findings[`${run.id}:${finding.id}`] = state;
      }
    }
    for (const draft of this.drafts(reviewId)) {
      const state = judge(draft.sha, draft.path, draft.line, draft.startLine);
      if (state !== 'current') result.drafts[draft.id] = state;
    }
    for (const item of review.posted) {
      const state = judge(item.sha, item.path, item.line, item.startLine);
      if (state !== 'current') result.posted[item.id] = state;
    }
    return result;
  }

  async #compare(review: Review, base: string, head: string): Promise<github.GhCompareFile[]> {
    const key = `${review.host}/${review.repo}:${base}...${head}`;
    const hit = this.#compared.get(key);
    if (hit) return hit;
    const files = await this.#github.compareCommits({ host: review.host, repo: review.repo, base, head });
    if (this.#compared.size >= 100) this.#compared.delete(this.#compared.keys().next().value!);
    this.#compared.set(key, files);
    return files;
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
    const logins = [...new Set(comments.map((comment) => comment.user?.login).filter((login): login is string => !!login))];
    const names = new Map(await Promise.all(logins.map(async (login) =>
      [login, await this.#github.userName({ host: review.host, login }).catch((error) => {
        console.warn(`[reviews] Could not look up ${login} on ${review.host}:`, error);
        return null;
      })] as const)));
    return { viewer, threads: buildThreads(comments, review, viewer, names) };
  }

  /** The addressed marks of a pull request's comments, from a stored review when there is one, else the marks kept before one is added. */
  addressedMarks(host: string, repo: string, number: number): Record<string, AddressedVerdict> {
    const marks: Record<string, AddressedVerdict> = { ...(this.#data.prMarks?.[prMarkKey(host, repo, number)] ?? {}) };
    for (const review of this.#data.reviews) {
      if (review.host.toLowerCase() !== host.toLowerCase() || review.repo.toLowerCase() !== repo.toLowerCase() || review.number !== number) continue;
      for (const [threadId, verdict] of Object.entries(review.threadStatus)) marks[threadId] = verdict;
      for (const posted of review.posted) if (posted.ghId !== null && posted.addressed) marks[String(posted.ghId)] = posted.addressed;
    }
    return marks;
  }

  /**
   * Marks a pull request comment addressed (or clears the mark) from the Source control/OpenSpec comment lists.
   * Goes through the stored review's own marks when there is one; otherwise keeps the mark until that PR is added.
   */
  markPullRequestComment(input: { host: string; repo: string; number: number; id: string; commentId?: number | null; status: AddressedStatus | null }): void {
    if (input.status !== null && !ADDRESSED.includes(input.status)) throw fail('Invalid status');
    const keys = commentMarkKeys(input);
    if (!keys.length) throw fail('There is no such comment', 404);
    const review = this.#data.reviews.find((item) =>
      item.host.toLowerCase() === input.host.toLowerCase() && item.repo.toLowerCase() === input.repo.toLowerCase() && item.number === input.number);
    if (review) {
      if (input.status !== null) this.mark(review.id, { threadId: keys[0], status: input.status });
      else for (const key of keys) this.mark(review.id, { threadId: key, status: null });
      return;
    }
    const key = prMarkKey(input.host, input.repo, input.number);
    if (input.status !== null) {
      this.#data.prMarks = this.#data.prMarks ?? {};
      this.#data.prMarks[key] = {
        ...(this.#data.prMarks[key] ?? {}),
        [keys[0]!]: { status: input.status, evidence: 'Marked by you', at: now(), sha: null, manual: true },
      };
    } else if (this.#data.prMarks?.[key]) {
      for (const markKey of keys) delete this.#data.prMarks[key]![markKey];
      if (!Object.keys(this.#data.prMarks[key]!).length) delete this.#data.prMarks[key];
      if (!Object.keys(this.#data.prMarks).length) delete this.#data.prMarks;
    }
    this.#save();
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
   * Starts a session that judges whether the code at the current head
   * addresses some posted comments (all of them when none are named) and GitHub
   * threads. Its answers land on the comments when the session ends.
   */
  async checkAddressed(reviewId: string, input: { postedIds?: string[]; threadIds?: Array<number | string> } = {}): Promise<AddressedCheck> {
    const review = this.get(reviewId);
    const scope = await this.#scopeOf(review);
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
  for (const verdict of [...stored.posted.map((item) => item.addressed), ...Object.values(stored.threadStatus)]) {
    if (verdict && RETIRED_MARKS.includes(verdict.status)) verdict.status = 'not-addressed';
  }
  return stored;
}

const ref = (review: Review) => ({ host: review.host, repo: review.repo, number: review.number });

/** Added, deleted, renamed or modified, from the header of a file's patch. */
export function patchStatus(patch: string): OrderInput['status'] {
  const head = patch.slice(0, patch.search(/^@@ /m) >>> 0);
  if (/^new file mode/m.test(head)) return 'A';
  if (/^deleted file mode/m.test(head)) return 'D';
  return /^rename from /m.test(head) ? 'R' : 'M';
}

/** The text of a new file: the added lines of its patch; undefined for a binary file. */
export function addedText(patch: string): string | undefined {
  const at = patch.search(/^@@ /m);
  if (at < 0) return /^Binary files /m.test(patch) ? undefined : '';
  return patch.slice(at).split('\n').filter((line) => line.startsWith('+')).map((line) => line.slice(1)).join('\n');
}
export const runDir = (reviewId: string, runId: string) => path.join(paths.reviews(), reviewId, runId);
export const slotDir = (reviewId: string, runId: string, slot: ReviewRunSlot['slot']) => path.join(runDir(reviewId, runId), slot === 'review' ? 'review' : slot === 'judge' ? 'judge' : `review-${slot}`);

/** What a session of this run starts with: the shared configuration, overridden field by field by its role's own. */
export function slotConfiguration(configuration: ReviewConfiguration | undefined, slot: ReviewRunSlot['slot']): ReviewConfiguration | undefined {
  if (!configuration?.roles) return configuration;
  const { roles, ...shared } = configuration;
  const own = slot === 'review' ? undefined : roles[slot];
  return { ...shared, ...Object.fromEntries(Object.entries(own ?? {}).filter(([, value]) => value !== undefined)) };
}

function validateConfiguration(configuration: ReviewConfiguration): void {
  if (configuration.backend !== undefined && !['copilot', 'openrouter', 'deepseek'].includes(configuration.backend)) throw fail('Unknown review backend.');
  for (const key of ['presetId', 'model', 'thinking'] as const) {
    if (configuration[key] !== undefined && (typeof configuration[key] !== 'string' || !configuration[key]?.trim())) throw fail(`Invalid review ${key}.`);
  }
  if (configuration.contextTier !== undefined && !['default', 'long_context'].includes(configuration.contextTier)) throw fail('Unknown review context tier.');
  if (configuration.roles === undefined) return;
  const roles = configuration.roles as Record<string, ReviewRoleConfiguration | undefined> | null;
  if (!roles || typeof roles !== 'object' || Array.isArray(roles)) throw fail('Invalid review roles.');
  for (const [role, own] of Object.entries(roles)) {
    if (!['a', 'b', 'judge'].includes(role)) throw fail(`Unknown review role ${role}.`);
    if (!own || typeof own !== 'object') throw fail(`Invalid configuration for review role ${role}.`);
    if ('backend' in own || 'roles' in own) throw fail('The backend is shared: a review role cannot pick its own.');
    validateConfiguration(own);
  }
}

function slotsFor(kind: ReviewRun['kind']): ReviewRunSlot[] {
  if (kind === 'single') return [{ slot: 'review', label: 'Reviewer', sessionId: null, state: 'pending' }];
  return [
    { slot: 'a', label: 'Reviewer A', sessionId: null, state: 'pending' },
    { slot: 'b', label: 'Reviewer B', sessionId: null, state: 'pending' },
    { slot: 'judge', label: 'Judge', sessionId: null, state: 'pending' },
  ];
}

/** What a caller adds to a review run: criteria it already read, or the user's choice about criteria that could not be read. */
export interface StartOptions {
  /** Criteria already read (a group reads them once for all its pull requests). */
  criteria?: ReviewCriteria;
  /** Go on although the acceptance criteria could not be read; the run records that they were skipped. */
  withoutCriteria?: boolean;
  /** Read Jira again instead of using what was remembered (the user pressed "Try again"). */
  refreshCriteria?: boolean;
}

/** The ids a targeted re-review is asked to look at again. */
export interface FocusInput {
  findings?: Array<{ id: string; runId?: string }>;
  drafts?: string[];
  posted?: string[];
}

/** A range start is real only when it comes before the last line. */
const rangeStart = (start: number | null | undefined, line: number): boolean =>
  Number.isInteger(start) && (start as number) > 0 && (start as number) < line;

/** Every line of the comment is a commentable line of the diff: a range cannot reach across a gap between hunks. */
function isCommentable(lines: Set<number> | undefined, comment: { line: number; startLine?: number | null }): boolean {
  if (!lines) return false;
  const first = rangeStart(comment.startLine, comment.line) ? comment.startLine! : comment.line;
  for (let at = first; at <= comment.line; at += 1) if (!lines.has(at)) return false;
  return true;
}

/** Old-side line ranges of a patch's hunks (`@@ -start,count`): the lines a push removed or replaced. */
export function changedRanges(patch: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(line);
    if (!hunk) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    // A pure insertion (count 0) leaves the old lines as they were: it only moves them.
    if (count > 0) ranges.push([start, start + count - 1]);
  }
  return ranges;
}

/**
 * What a push did to one comment or finding, from the files it changed: `invalidated`
 * when its file is gone or the lines it points at were edited, `shifted` when the file
 * changed elsewhere (so the line may have moved), `current` when the file was not touched.
 */
export function itemFreshness(files: github.GhCompareFile[], file: string, line: number | null, startLine: number | null): ReviewItemFreshness {
  const hit = files.find((item) => item.filename === file) ?? files.find((item) => item.previous_filename === file);
  if (!hit) return 'current';
  if (hit.status === 'removed' || hit.previous_filename === file) return 'invalidated';
  if (!hit.patch || !line) return 'shifted';
  const from = rangeStart(startLine, line) ? startLine! : line;
  return changedRanges(hit.patch).some(([start, end]) => start <= line && end >= from) ? 'invalidated' : 'shifted';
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

/** Some GitHub Enterprise versions return only a diff position for pending comments. */
export function commentLineInDiff(comment: github.GhReviewComment, patch: string): number | null {
  if (comment.line != null || comment.original_line != null) return comment.line ?? comment.original_line ?? null;
  const target = comment.position ?? comment.original_position;
  if (target == null || target <= 0) return null;
  let position = 0;
  let next = 0;
  let inHunk = false;
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      if (inHunk) position += 1;
      next = Number(hunk[1]);
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    position += 1;
    if (line.startsWith('+') || line.startsWith(' ')) {
      if (position === target) return next;
      next += 1;
    } else if (position === target) {
      return null;
    }
  }
  return null;
}

/** Groups the pull request's review comments into threads (a root and its replies). */
export function buildThreads(
  comments: github.GhReviewComment[],
  review: Pick<StoredReview, 'posted' | 'threadStatus'>,
  viewer: string | null,
  names: ReadonlyMap<string, string | null> = new Map(),
): ReviewThread[] {
  const roots = comments.filter((comment) => !comment.in_reply_to_id);
  return roots.map((root) => {
    const posted = review.posted.find((item) => item.ghId === root.id) ?? null;
    const author = root.user?.login ?? null;
    return {
      id: root.id,
      nodeId: root.node_id ?? null,
      path: root.path,
      line: root.line ?? root.original_line ?? null,
      outdated: root.line === null || root.line === undefined,
      url: root.html_url ?? null,
      author,
      authorName: author ? names.get(author) ?? null : null,
      body: root.body,
      diffHunk: root.diff_hunk ? commentContext(root.diff_hunk, root.line ?? root.original_line ?? null) : undefined,
      createdAt: root.created_at ?? null,
      replies: comments
        .filter((comment) => comment.in_reply_to_id === root.id)
        .map((reply) => ({
          author: reply.user?.login ?? null,
          authorName: reply.user?.login ? names.get(reply.user.login) ?? null : null,
          body: reply.body,
          createdAt: reply.created_at ?? null,
          url: reply.html_url ?? null,
        })),
      postedId: posted?.id ?? null,
      mine: !!posted || (!!viewer && author === viewer),
      addressed: posted?.addressed ?? review.threadStatus[String(root.id)] ?? null,
    };
  });
}

export function commentContext(patch: string, line: number | null): string {
  if (!line) return patch;
  let next = 0;
  const selected: string[] = [];
  for (const text of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) { next = Number(hunk[1]); continue; }
    if (next >= line - 6 && next <= line + 6) selected.push(text);
    if (text.startsWith('+') || text.startsWith(' ')) next += 1;
  }
  return selected.length ? `Comment at new-file line ${line}\n${selected.join('\n')}` : patch;
}

// ---------- prompts ----------

const REVIEW_RULES = 'You are reviewing the pull request of someone else. Do not change a file of the repository, run git '
  + 'commands that change it, push, or post to GitHub: you report, and changing the code is not your job. '
  + 'Only the app posts, and only what the user submits. Nobody watches this session: do not ask the user questions. '
  + 'Decide yourself and state your assumptions in the review.';

function fetching(review: Review, outDir: string): string {
  return `Read the pull request with the gh CLI: \`gh pr view ${review.number} --repo ${review.host}/${review.repo} --json title,body,files,commits,reviews,comments,headRefOid,baseRefName\`, `
    + `\`gh pr diff ${review.number} --repo ${review.host}/${review.repo}\` and \`gh api --hostname ${review.host} repos/${review.repo}/pulls/${review.number}/comments\`. `
    + 'Review the FULL pull request diff, not HEAD^ or only its last commit. The gh diff is the source of truth for what changed. '
    + 'Read code at the reviewed head (use git show <head>:<path> if the working folder is on another branch). Never infer the PR scope from the local default branch. '
    + `If you need to save a large diff, use ${path.join(outDir, 'pr.diff')}. Keep all scratch files and redirected output inside ${outDir}, never TEMP, /tmp, or the repository. `
    + 'If a read-only tool or external source is unavailable, use another read-only approach and state what you could not verify; do not repeatedly retry a blocked call.';
}

/** How finding prose is written: the app renders "problem", "fix" and review.md as GitHub-flavoured Markdown. */
const MARKDOWN_RULES = 'Write "problem", "fix", "label" and review.md as clean GitHub-flavoured Markdown that a person reads easily: '
  + 'put identifiers, method calls, annotations, config keys, file paths and short code in `inline code` (for example `getRows`, `@CacheResult`, `quarkus.rest-client.read-timeout=60000`, `src/main/App.java`); '
  + 'put code of more than one line in a fenced block with a language tag; use short paragraphs or bullets, not one dense block of text; use **bold** sparingly, for the key point only. '
  + '"problem" and "fix" are also joined into the comment the user may post to GitHub, so keep them natural prose to the author that renders correctly there. '
  + 'The author reads it as a comment on one line, so be brief: "problem" says in two or three short sentences what goes wrong and when, "fix" in one or two what to do instead. Leave how you verified it, long evidence and alternatives to review.md and "related". '
  + 'The app adds the \`\`\`suggestion block itself from "suggestion" (raw replacement code): never write a fence or a suggestion block inside "suggestion", and use a suggestion block in prose only if it is a literal replacement of the commented lines.';

const FINDINGS_SHAPE = '{ "version": 1, "headSha": "<the head commit you reviewed>", "verdict": "APPROVE" | "APPROVE_WITH_CHANGES" | "REVISE", '
  + '"summary": "<one or two sentences: what the change does and whether it is safe to merge>", "findings": [ { "id": "B1", "severity": "blocker" | "major" | "minor" | "nit" | "info", '
  + '"file": "<path as in the diff>", "startLine": 10, "line": 12, "title": "<the problem in at most ten words, plain text, no trailing period>", "problem": "what is wrong and why it matters (Markdown)", "fix": "what to do, in words (Markdown)", '
  + '"suggestion": "the exact replacement for lines startLine..line (or just line) of the new file, as it should read after the fix", '
  + '"related": [ { "file": "<path>", "startLine": 40, "endLine": 52, "label": "why this code matters here", "code": "the code, copied from the repository" } ] } ] }. '
  + 'Every finding that has a concrete code fix carries a "suggestion": the exact text that replaces those lines, without markdown fences or line numbers, with the indentation of the file. '
  + '"startLine" is only for a suggestion that replaces several lines; leave it out for one line. A "suggestion" only makes sense on a line inside the diff. '
  + '"related" holds the other code a reader needs to judge the finding (the caller, the helper that does or does not validate, the test that covers it), copied exactly, a few lines each, at most three';

/** The delivery rule shared by the single reviewer and the judge: the user reads the chat reply as the review. */
const PRINT_FULL_REVIEW = 'reply with the COMPLETE text of review.md exactly as you wrote it — the whole Markdown review '
  + '(the verdict, every finding with its location, evidence, impact and fix, and the resolved or not-verified notes), '
  + 'not a summary: the user reads your reply in the chat.';

function criteriaSection(criteria: ReviewCriteria | undefined): string {
  const block = criteriaBlock(criteria);
  if (!block) return '';
  return 'This pull request belongs to a Jira item. Review it against the acceptance criteria below, which the user wrote down as what "done" means:\n'
    + `${block}\n\n`
    + 'Add an "Acceptance criteria" section to review.md: for each criterion say whether this pull request covers it (covered, partly, not covered or cannot tell), with the file and line that shows it. '
    + 'The item may have other pull requests, so a criterion this pull request does not touch is not a finding by itself; raise a finding when the pull request implements one wrongly, contradicts it or breaks it.\n\n';
}

export function reviewerPrompt(review: Review, run: Pick<ReviewRun, 'headSha' | 'criteria'>, outDir: string, slot: ReviewRunSlot['slot'], focus?: ReviewFocusItem[], dismissed: string[] = []): string {
  const second = slot === 'a' || slot === 'b'
    ? 'You are one of two reviewers who review this pull request independently and in parallel: do your own complete review and do not look for the other reviewer\'s files.\n\n'
    : '';
  const delivery = second
    ? 'Reply with a short summary when you are done: the verdict, the blocking findings and where your files are.'
    : focus?.length
      ? 'When you are done, write findings.json, then reply with the updated findings and the resolved list in full, exactly as you wrote them to findings.json.'
      : `When you are done, write review.md and findings.json, then ${PRINT_FULL_REVIEW}`;
  return `Review pull request #${review.number} in ${review.host}/${review.repo}: "${review.title}".\n`
    + `Reviewed head commit: ${run.headSha ?? 'the current head'}\n\n`
    + 'Follow the pr-review skill (PR mode). '
    + `${REVIEW_RULES}\n\n${second}${fetching(review, outDir)}\n\n${focus?.length ? focusSection(focus) : criteriaSection(run.criteria) + dismissedSection(dismissed)}`
    + `Write your results only in ${outDir}:\n`
    + `1. review.md: the Markdown review in the pr-review template, ending with a line \`VERDICT: <verdict>\`. Create it early and keep it up to date.\n`
    + `2. findings.json when the review is done, repeating every finding: ${FINDINGS_SHAPE}. `
    + 'A finding that points at code uses a line of the new version of the file, inside the diff when possible (only those lines can get an inline comment).\n'
    + `${MARKDOWN_RULES}\n`
    + `Only report findings you are confident about; a wrong finding is worse than a missing one. ${delivery}`;
}

/** Findings of earlier runs the user set aside, newest run first. */
function dismissedFindings(review: Review): string[] {
  return review.runs.flatMap((run) => (run.findings ?? [])
    .filter((finding) => review.dismissed?.[`${run.id}:${finding.id}`])
    .map((finding) => `${finding.file}${finding.line ? `:${finding.line}` : ''}: ${finding.problem.replace(/\s+/g, ' ').slice(0, 300)}`)).slice(0, 20);
}

function dismissedSection(dismissed: string[]): string {
  if (!dismissed.length) return '';
  return 'The user already read these findings of an earlier review and decided not to raise them. Do not report them again unless the code they are about changed in a way that makes them worse:\n'
    + `${dismissed.map((item) => `- ${item}`).join('\n')}\n\n`;
}

/** The first message of a conversation about a pull request that has no AI review: what it is about, then the question. */
export function chatPrompt(review: Review, message: string): string {
  return `${message}\n\n---\nThis is about pull request #${review.number} in ${review.host}/${review.repo}: "${review.title}" (${review.url}), head commit ${review.headSha ?? 'unknown'}, which is checked out in the working folder. `
    + `The user is reviewing it: help them understand and judge it. Read it with \`gh pr view ${review.number} --repo ${review.host}/${review.repo}\` and \`gh pr diff ${review.number} --repo ${review.host}/${review.repo}\`. `
    + 'Do not change files, push, or post to GitHub. Answer briefly, and name code as file:line.';
}

/** What a targeted re-review is asked to do instead of reviewing the whole pull request. */
export function focusSection(focus: ReviewFocusItem[]): string {
  const rows = focus.map((item) => [
    `- ${item.kind} ${item.id}: ${item.path || '(general)'}${item.line ? `:${item.line}` : ''}${item.sha ? ` (written on commit ${item.sha})` : ''}`,
    `  said: ${JSON.stringify(item.text.slice(0, 1200))}`,
  ].join('\n')).join('\n');
  return 'This is a TARGETED re-review: do not review the whole pull request again. The items below were written on an earlier commit and the pull request has moved '
    + 'since (use read-only git, `git diff <commit>..<head>` or `gh api repos/<owner>/<repo>/compare/<commit>...<head>`, to see what changed). For each item, read the code at the reviewed head and decide whether it still applies.\n'
    + `${rows}\n\n`
    + 'In findings.json, list only the items that STILL apply, each with the id above as its "id", the file and the line numbers as they are at the reviewed head, and an updated "suggestion" and "related". '
    + 'Put every item that no longer applies in a top-level "resolved": [ { "id": "<the id above>", "reason": "<one sentence, with file:line of the code that fixed or removed it>" } ]. '
    + 'Every item must end up in exactly one of the two lists. Do not add findings about anything else.\n\n';
}

export function judgePrompt(review: Review, run: Pick<ReviewRun, 'headSha' | 'criteria'>, inputs: Array<{ label: string; dir: string; failed: boolean }>, outDir: string): string {
  const list = inputs.map((input) => `- ${input.label}: ${input.dir}${input.failed ? ' (this reviewer failed: the folder may be empty or partial)' : ''}`).join('\n');
  return `You are the judge of a two-reviewer code review of pull request #${review.number} in ${review.host}/${review.repo}: "${review.title}".\n`
    + `Reviewed head commit: ${run.headSha ?? 'the current head'}\n\n`
    + `${REVIEW_RULES}\n\nThe reviewers' folders (each holds review.md and findings.json; read them, never change them):\n${list}\n\n`
    + `${fetching(review, outDir)}\n\n${criteriaSection(run.criteria)}`
    + 'Verify EVERY finding yourself against the diff and the code. Drop findings that are wrong, not caused by this pull request, '
    + 'or that you cannot verify; merge the ones with the same root cause. Do not keep a finding because both reviewers made it. '
    + 'Keep the "suggestion" and "related" code of the findings you verify, and correct them when they are wrong (check each suggestion replaces exactly the lines it names). '
    + `${MARKDOWN_RULES} Rewrite a reviewer's "problem" or "fix" that is not formatted that way.\n\n`
    + `Write the merged result only in ${outDir}: review.md (the pr-review template, saying it is a merged review of two reviewers `
    + `verified by a judge, ending with \`VERDICT: <verdict>\`) and findings.json in this shape: ${FINDINGS_SHAPE}, where each finding `
    + 'also has "reviewers": ["A"] | ["B"] | ["A","B"], plus a top-level "dropped": [ { "id", "reason" } ] for what you rejected. '
    + `When you are done, write review.md and findings.json, then ${PRINT_FULL_REVIEW}`;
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
    + `${REVIEW_RULES}\n\n${fetching(review, outDir)} Read the replies on each thread too: an answer of the author counts for what it says, `
    + 'but judge the code, not only the words. Use read-only git commands (git log, git diff <commit>..<head>) to see what changed since a comment was written.\n\n'
    + `The comments:\n${rows}\n\n`
    + `Write the final result to ${outDir}/addressed.json: { "headSha": "<head>", "results": [ { "id": "<the comment id>", `
    + '"status": "addressed" | "not-addressed", "evidence": "<one or two sentences, with file:line>" } ] }. '
    + 'Give one result for every comment. "addressed" only when the code shows it: a partial fix, or one you cannot verify, is "not-addressed", and the evidence says which.';
}

// ---------- reading what the agents wrote ----------

function findingsOutputError(dir: string): string | null {
  let raw: { findings?: unknown; verdict?: unknown };
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  } catch {
    return 'The reviewer did not write a valid findings.json.';
  }
  if (!Array.isArray(raw?.findings) || !['APPROVE', 'APPROVE_WITH_CHANGES', 'REVISE'].includes(String(raw.verdict))) {
    return 'findings.json must include a verdict and a findings array.';
  }
  return null;
}

export function readFindings(dir: string): { findings: Finding[]; verdict: string | null; summary: string | null } {
  let raw: { findings?: Array<Partial<Finding> & { file?: string; problem?: string; title?: string }>; verdict?: unknown; summary?: unknown } = {};
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, 'findings.json'), 'utf8'));
  } catch {
    return { findings: [], verdict: verdictFromMarkdown(dir), summary: null };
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
      ...(rangeStart(item.startLine, typeof item.line === 'number' ? item.line : 0) ? { startLine: item.startLine as number } : {}),
      ...(item.title && item.problem ? { title: String(item.title).replace(/\s+/g, ' ').trim().slice(0, 140) } : {}),
      problem: String(item.problem ?? item.title ?? ''),
      fix: item.fix ? String(item.fix) : undefined,
      // `code` is the older name of the suggested replacement.
      suggestion: item.suggestion ?? item.code ? String(item.suggestion ?? item.code) : undefined,
      related: readSnippets(item.related),
      reviewers: Array.isArray(item.reviewers) ? item.reviewers.map(String) : undefined,
    }));
  const verdict = typeof raw.verdict === 'string' && raw.verdict.trim() ? raw.verdict.trim() : verdictFromMarkdown(dir);
  const summary = typeof raw.summary === 'string' && raw.summary.trim() ? raw.summary.trim().slice(0, 1500) : null;
  return { findings, verdict, summary };
}

/** Code blocks shown with a finding; anything that is not a file and some code is dropped. */
function readSnippets(value: unknown): FindingSnippet[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const snippets = value
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && typeof (item as { code?: unknown }).code === 'string' && !!(item as { code: string }).code.trim())
    .slice(0, 5)
    .map((item) => {
      const start = Number(item.startLine);
      const end = Number(item.endLine);
      return {
        file: String(item.file ?? ''),
        startLine: Number.isInteger(start) && start > 0 ? start : null,
        endLine: Number.isInteger(end) && end > 0 ? end : null,
        label: item.label ? String(item.label).slice(0, 200) : undefined,
        code: String(item.code).slice(0, 6000),
      };
    });
  return snippets.length ? snippets : undefined;
}

/** The items a targeted re-review says no longer apply. */
export function readResolved(dir: string): { id: string; reason: string }[] {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'findings.json'), 'utf8')) as { resolved?: unknown };
    if (!Array.isArray(raw.resolved)) return [];
    return raw.resolved
      .filter((item): item is { id: unknown; reason?: unknown } => !!item && typeof item === 'object' && (item as { id?: unknown }).id !== undefined)
      .map((item) => ({ id: String(item.id), reason: String(item.reason ?? '').slice(0, 500) }));
  } catch {
    return [];
  }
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
      .filter((item): item is { id: unknown; status: string; evidence?: unknown } =>
        !!item && typeof item === 'object' && [...ADDRESSED, ...RETIRED_MARKS].includes(String((item as { status?: unknown }).status)))
      .map((item) => ({ id: String(item.id), status: item.status === 'addressed' ? 'addressed' : 'not-addressed', evidence: String(item.evidence ?? '').slice(0, 1000) }));
  } catch {
    return [];
  }
}
