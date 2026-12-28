import fs from 'node:fs';
import path from 'node:path';
import type {
  Review,
  ReviewConfiguration,
  ReviewCoverage,
  ReviewCoverageStatus,
  ReviewCriteria,
  ReviewGroup,
  ReviewGroupFinding,
  ReviewGroupMember,
  ReviewGroupSynthesis,
  ReviewRun,
  SessionState,
} from '@howlness/protocol';
import { paths, shortId } from './paths.js';
import { readJson, writeJson } from './store.js';
import type { ReviewCosts } from './review-cost.js';
import { criteriaBlock, criteriaNotice, readCriteria, reviewJiraKeys, skipMissing, type ReviewCriteriaSource } from './review-criteria.js';
import { slotConfiguration, slotDir, type ReviewSessionPort, type ReviewStore } from './reviews.js';

/** What the group runner needs from the review store; tests give it the real store over fakes. */
export type GroupReviews = Pick<ReviewStore, 'list' | 'get' | 'start' | 'stop' | 'pullState' | 'workspace'>;

interface GroupsFile {
  groups: ReviewGroup[];
}

/** How many pull requests of a group are reviewed at once: each one is a whole review with its own sessions. */
export const GROUP_CONCURRENCY = 3;
const MAX_GROUPS_PER_KEY = 10;
const ACTIVE = new Set<ReviewGroup['state']>(['reviewing', 'synthesizing']);
const VERDICTS = ['APPROVE', 'APPROVE_WITH_CHANGES', 'REVISE'] as const;
const COVERAGE: ReviewCoverageStatus[] = ['covered', 'partly', 'not-covered', 'cannot-tell'];
const SEVERITIES: ReviewGroupFinding['severity'][] = ['blocker', 'major', 'minor', 'nit', 'info'];
const now = () => new Date().toISOString();
const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const label = (review: Pick<Review, 'repo' | 'number'>) => `${review.repo}#${review.number}`;

export interface StartGroupOptions {
  kind?: 'single' | 'complex';
  configuration?: ReviewConfiguration;
  /** Go on although the acceptance criteria could not be read. */
  withoutCriteria?: boolean;
  /** Read Jira again (the user pressed "Try again"). */
  refreshCriteria?: boolean;
}

/**
 * "Review all with AI" (ADR-0065): reviews every open pull request of one Jira item (a fresh review of the same head is
 * reused, at most three run at once), then one session compares them against the item's acceptance criteria and gives
 * one verdict. Nothing it makes is ever posted; posting stays per pull request, from the pull request's own review.
 */
export class ReviewGroups {
  #reviews: GroupReviews;
  #sessions: ReviewSessionPort;
  #criteria: ReviewCriteriaSource;
  #costs: Pick<ReviewCosts, 'all'> | null;
  #pollMs: number;
  #concurrency: number;
  #data: GroupsFile;
  #active = new Map<string, { stop: boolean }>();
  #closed = false;

  constructor(options: {
    reviews: GroupReviews;
    sessions: ReviewSessionPort;
    criteria: ReviewCriteriaSource;
    costs?: Pick<ReviewCosts, 'all'>;
    pollMs?: number;
    concurrency?: number;
  }) {
    this.#reviews = options.reviews;
    this.#sessions = options.sessions;
    this.#criteria = options.criteria;
    this.#costs = options.costs ?? null;
    this.#pollMs = options.pollMs ?? 1000;
    this.#concurrency = options.concurrency ?? GROUP_CONCURRENCY;
    this.#data = readJson<GroupsFile>(paths.reviewGroupsIndex(), { groups: [] });
    this.#data.groups = Array.isArray(this.#data.groups) ? this.#data.groups : [];
    this.#interruptStale();
  }

  #save(): void {
    if (!this.#closed) writeJson(paths.reviewGroupsIndex(), this.#data);
  }

  /** A group that was going when the engine stopped has no loop driving it any more: it can be resumed. */
  #interruptStale(): void {
    let changed = false;
    for (const group of this.#data.groups) {
      if (!ACTIVE.has(group.state)) continue;
      group.state = 'interrupted';
      group.finishedAt = now();
      for (const member of group.members) if (member.state === 'running') member.state = 'stopped';
      changed = true;
    }
    if (changed) this.#save();
  }

  close(): void {
    this.#closed = true;
  }

  /** The groups, newest first, with what each one's comparing session cost. */
  list(): ReviewGroup[] {
    const costs = this.#costs?.all().groups;
    const known = new Set(this.#reviews.list().map((review) => review.id));
    return this.#data.groups.map((group) => {
      const cost = costs?.get(group.id) ?? null;
      return { ...group, members: group.members.filter((member) => known.has(member.reviewId)), cost };
    });
  }

  get(id: string): ReviewGroup {
    const group = this.#data.groups.find((item) => item.id === id);
    if (!group) throw fail('review group not found', 404);
    return group;
  }

  async start(rawKey: string, options: StartGroupOptions = {}): Promise<ReviewGroup> {
    const key = String(rawKey ?? '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9]+-\d+$/.test(key)) throw fail('Give a Jira key like PROJ-123');
    if (this.#data.groups.some((group) => group.key === key && ACTIVE.has(group.state))) throw fail(`The pull requests of ${key} are already being reviewed`, 409);
    const kind = options.kind ?? 'single';
    if (kind !== 'single' && kind !== 'complex') throw fail('The kind of review must be "single" or "complex"');

    const candidates = this.#reviews.list().filter((review) => reviewJiraKeys(review).includes(key));
    const states = await Promise.all(candidates.map(async (review) => ({ review, state: await this.#reviews.pullState(review.id).catch(() => null) })));
    // Only open pull requests are reviewed; one that cannot be read is tried anyway and fails on its own.
    const open = states.filter((item) => item.state?.open ?? true).map((item) => item.review);
    if (!candidates.length) throw fail(`No pull request of ${key} is in the list`);
    if (!open.length) throw fail(`No pull request of ${key} is open`);

    let criteria: ReviewCriteria = await readCriteria([key], this.#criteria, { refresh: options.refreshCriteria });
    const missing = criteria.status === 'missing';
    if (missing && options.withoutCriteria) criteria = skipMissing(criteria);

    // A group waiting for the user's choice is replaced by the next try; finished groups are kept for their cost.
    this.#data.groups = this.#data.groups.filter((group) => !(group.key === key && group.state === 'criteria-missing'));
    const group: ReviewGroup = {
      id: shortId('rg'),
      key,
      state: missing && !options.withoutCriteria ? 'criteria-missing' : 'reviewing',
      kind,
      ...(options.configuration ? { configuration: options.configuration } : {}),
      createdAt: now(),
      finishedAt: null,
      criteria,
      members: open.map((review): ReviewGroupMember => ({ reviewId: review.id, state: 'waiting' })),
      sessionId: null,
      synthesis: null,
      error: null,
    };
    if (group.state === 'criteria-missing') group.finishedAt = now();
    this.#data.groups.unshift(group);
    this.#trim(key);
    this.#save();
    if (group.state === 'reviewing') this.#drive(group);
    return group;
  }

  /** Stops what the group started: its own review runs and the comparing session. Reviews the user started are left going. */
  async stop(id: string): Promise<ReviewGroup> {
    const group = this.get(id);
    if (!ACTIVE.has(group.state)) return group;
    const control = this.#active.get(id);
    if (control) control.stop = true;
    await Promise.all(group.members
      .filter((member) => member.state === 'running' && member.source === 'new' && member.runId)
      .map((member) => this.#reviews.stop(member.reviewId, member.runId!).catch(() => undefined)));
    if (group.state === 'synthesizing' && group.sessionId) await this.#sessions.stop(group.sessionId).catch(() => undefined);
    if (!control) this.#finish(group, 'stopped');
    return group;
  }

  /** Goes on with a stopped, failed or interrupted group: pull requests that already finished are kept. */
  resume(id: string): ReviewGroup {
    const group = this.get(id);
    if (!['stopped', 'error', 'interrupted'].includes(group.state)) throw fail('Only a stopped, failed or interrupted review can go on', 409);
    if (this.#data.groups.some((item) => item.key === group.key && ACTIVE.has(item.state))) throw fail(`The pull requests of ${group.key} are already being reviewed`, 409);
    for (const member of group.members) if (member.state !== 'done' && member.state !== 'reused') Object.assign(member, { state: 'waiting', error: null, runId: null, source: undefined });
    group.state = 'reviewing';
    group.error = null;
    group.finishedAt = null;
    group.synthesis = null;
    this.#save();
    this.#drive(group);
    return group;
  }

  remove(id: string): void {
    const group = this.get(id);
    if (ACTIVE.has(group.state)) throw fail('Stop the review first', 409);
    this.#data.groups = this.#data.groups.filter((item) => item.id !== id);
    fs.rmSync(paths.reviewGroupDir(id), { recursive: true, force: true });
    this.#save();
  }

  #trim(key: string): void {
    const own = this.#data.groups.filter((group) => group.key === key);
    for (const old of own.slice(MAX_GROUPS_PER_KEY).filter((group) => !ACTIVE.has(group.state))) {
      this.#data.groups = this.#data.groups.filter((item) => item.id !== old.id);
      fs.rmSync(paths.reviewGroupDir(old.id), { recursive: true, force: true });
    }
  }

  #drive(group: ReviewGroup): void {
    const control = { stop: false };
    this.#active.set(group.id, control);
    void this.#execute(group, control)
      .catch((error) => this.#finish(group, control.stop ? 'stopped' : 'error', error instanceof Error ? error.message : String(error)))
      .finally(() => this.#active.delete(group.id));
  }

  #finish(group: ReviewGroup, state: ReviewGroup['state'], error: string | null = null): void {
    group.state = state;
    group.finishedAt = now();
    if (error) group.error = error;
    for (const member of group.members) if (member.state === 'running' || member.state === 'waiting') member.state = 'stopped';
    this.#save();
  }

  async #execute(group: ReviewGroup, control: { stop: boolean }): Promise<void> {
    const queue = group.members.filter((member) => member.state === 'waiting');
    const workers = Array.from({ length: Math.min(this.#concurrency, queue.length) }, async () => {
      for (let member = queue.shift(); member; member = queue.shift()) {
        if (control.stop || this.#closed) return;
        await this.#review(group, member, control);
      }
    });
    await Promise.all(workers);
    if (this.#closed) return;
    if (control.stop) return this.#finish(group, 'stopped');
    const usable = group.members.filter((member) => member.state === 'done' || member.state === 'reused');
    if (!usable.length) return this.#finish(group, 'error', 'None of the pull requests could be reviewed, so there is nothing to compare.');
    group.state = 'synthesizing';
    this.#save();
    await this.#synthesize(group, usable, control);
  }

  /** Reviews one pull request, or reuses the fresh review it has; a failure ends this pull request only. */
  async #review(group: ReviewGroup, member: ReviewGroupMember, control: { stop: boolean }): Promise<void> {
    try {
      const pull = await this.#reviews.pullState(member.reviewId);
      if (!pull.open) {
        Object.assign(member, { state: 'error', error: 'The pull request is no longer open.' });
        return;
      }
      if (pull.fresh) {
        Object.assign(member, { state: 'reused', runId: pull.fresh.id, source: 'reused' });
        return;
      }
      let run: ReviewRun | undefined;
      try {
        run = await this.#reviews.start(member.reviewId, group.kind, undefined, group.configuration, { criteria: group.criteria });
        member.source = 'new';
      } catch (error) {
        // The user started a review of this pull request themselves: wait for that one rather than refuse.
        if ((error as { status?: number }).status !== 409) throw error;
        run = this.#reviews.get(member.reviewId).runs.find((item) => item.state === 'queued' || item.state === 'running');
        if (!run) throw error;
        member.source = 'adopted';
      }
      member.runId = run.id;
      member.state = 'running';
      this.#save();
      const final = await this.#settle(member, control);
      if (this.#closed) return;
      if (final?.state === 'done') member.state = 'done';
      else if (control.stop || final?.state === 'stopped') member.state = 'stopped';
      else Object.assign(member, { state: 'error', error: final?.error ?? 'The review did not finish.' });
    } catch (error) {
      Object.assign(member, { state: 'error', error: error instanceof Error ? error.message : String(error) });
    } finally {
      this.#save();
    }
  }

  async #settle(member: ReviewGroupMember, control: { stop: boolean }): Promise<ReviewRun | undefined> {
    for (;;) {
      const run = this.#reviews.get(member.reviewId).runs.find((item) => item.id === member.runId);
      if (!run || (run.state !== 'queued' && run.state !== 'running') || this.#closed) return run;
      if (control.stop) return run.state === 'queued' || member.source !== 'new' ? { ...run, state: 'stopped' } : run;
      await new Promise((resolve) => setTimeout(resolve, this.#pollMs));
    }
  }

  async #synthesize(group: ReviewGroup, usable: ReviewGroupMember[], control: { stop: boolean }): Promise<void> {
    const inputs = usable.map((member) => {
      const review = this.#reviews.get(member.reviewId);
      const run = review.runs.find((item) => item.id === member.runId)!;
      const slot = run.slots?.some((item) => item.slot === 'judge') ? 'judge' : 'review';
      return { member, review, run, dir: slotDir(review.id, run.id, slot) };
    });
    const { scope, cwd } = await this.#reviews.workspace(inputs[0]!.review.id);
    const out = paths.reviewGroupDir(group.id);
    fs.mkdirSync(out, { recursive: true });
    fs.rmSync(path.join(out, 'synthesis.json'), { force: true });
    group.sessionId = await this.#sessions.start({
      scope,
      cwd,
      title: `Compare pull requests · ${group.key}`,
      prompt: synthesisPrompt(group, inputs.map(({ review, run, dir }) => ({ review, run, dir })), out),
      presetId: 'code-reviewer',
      groupId: group.id,
      skills: ['pr-review'],
      configuration: slotConfiguration(group.configuration, 'judge'),
    });
    this.#save();
    const sessionId = group.sessionId;
    const final = await this.#waitForIdle(sessionId, control);
    if (this.#closed) return;
    if (control.stop) return this.#finish(group, 'stopped');
    if (final !== 'idle') return this.#finish(group, 'error', `The comparing session ended in state ${final ?? 'unknown'} before it finished.`);
    const result = readSynthesis(out, group, inputs.map(({ review, run }) => ({ review, run })));
    if (typeof result === 'string') return this.#finish(group, 'error', result);
    group.synthesis = result;
    this.#finish(group, 'done');
  }

  async #waitForIdle(sessionId: string, control: { stop: boolean }): Promise<SessionState | null> {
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
}

// ---------- the comparing session ----------

const SYNTHESIS_SHAPE = '{ "version": 1, "verdict": "APPROVE" | "APPROVE_WITH_CHANGES" | "REVISE", '
  + '"summary": "<two to four sentences: what the pull requests do together and whether the Jira item is done>", '
  + '"coverage": [ { "id": "AC1", "issue": "<Jira key>", "criterion": "<the criterion, in its own words>", '
  + '"status": "covered" | "partly" | "not-covered" | "cannot-tell", "prs": ["<repo>#<number>"], "evidence": "<file and line, or why it cannot be told (Markdown)>" } ], '
  + '"findings": [ { "id": "X1", "severity": "blocker" | "major" | "minor" | "nit" | "info", "title": "<at most ten words>", '
  + '"problem": "<how the pull requests do not fit together, or what none of them does (Markdown)>", "fix": "<what to do (Markdown)>", '
  + '"pr": "<repo>#<number> of the pull request it matters most for", "file": "<path, if one file shows it>", "line": 12 } ] }';

export function synthesisPrompt(
  group: Pick<ReviewGroup, 'key' | 'criteria'>,
  members: Array<{ review: Review; run: ReviewRun; dir: string }>,
  outDir: string,
): string {
  const list = members.map(({ review, run, dir }) => [
    `- ${label(review)} "${review.title}" (${review.host}/${review.repo}, head ${run.headSha ?? 'unknown'})`,
    `  verdict ${run.verdict ?? 'unknown'}${run.summary ? `: ${run.summary}` : ''}`,
    `  ${run.findings?.length ?? 0} findings; its review is in ${dir} (review.md and findings.json; read them, never change them)`,
  ].join('\n')).join('\n');
  const criteria = criteriaBlock(group.criteria);
  return `You compare the pull requests of Jira item ${group.key} and say whether, together, they finish it.\n\n`
    + 'You are reviewing the work of someone else. Do not change a file of any repository, run git commands that change one, push, or post to GitHub or Jira: you only report, and nothing you write is posted. '
    + 'Nobody watches this session: do not ask the user questions. Decide yourself and state your assumptions.\n\n'
    + `The pull requests, each already reviewed on its own:\n${list}\n\n`
    + `${criteria ? `${criteria}\n\n` : ''}`
    + 'Read each review, then the pull requests themselves where a review is not enough (`gh pr diff <number> --repo <host>/<repo>`). '
    + `Keep all scratch files inside ${outDir}, never TEMP, /tmp or a repository.\n\n`
    + (group.criteria.issues.length
      ? 'Go through the acceptance criteria one by one, in order, and number them AC1, AC2, ... For EACH criterion say which pull request or requests cover it: '
        + '"covered" only when the code does it, "partly" when part of it is missing or wrong, "not-covered" when no pull request does it, "cannot-tell" when the code does not show it (say what you would need). '
        + 'Give the evidence: the file and line. Never invent a criterion and never mark one covered on the strength of a title or a description.\n\n'
      : 'The acceptance criteria were not read, so do not list coverage and say in the summary that they were not checked. Do not invent criteria.\n\n')
    + 'Then look at how the pull requests fit together: contradictions, a change one pull request needs from another that is missing, order of merging, shared contracts, '
    + 'and what the item needs that none of them does. Do not repeat a finding a single review already has. Each such finding names ONE primary pull request, the one the fix belongs in.\n\n'
    + 'The verdict is for the whole item: REVISE when a criterion is not covered or a pull request must change, APPROVE_WITH_CHANGES when only partly covered, unclear or minor things remain, APPROVE when every criterion is covered and nothing blocks. '
    + 'The app also lowers a verdict that the coverage or the single reviews do not support.\n\n'
    + `When you are done, write ${path.join(outDir, 'synthesis.json')} as JSON of this shape: ${SYNTHESIS_SHAPE}. `
    + `Also write ${path.join(outDir, 'synthesis.md')}, the same as a short Markdown report, then reply with that report in full: the user reads your reply in the chat.`;
}

const rank = (verdict: string | null | undefined) => {
  const at = VERDICTS.indexOf(verdict as (typeof VERDICTS)[number]);
  return at < 0 ? null : at;
};

/**
 * The verdict the group may give: what the comparing session claimed, lowered when the acceptance criteria or the single
 * reviews do not support it. A criterion that is not covered makes it REVISE; partly covered or impossible to tell, at
 * most APPROVE_WITH_CHANGES; no pull request may be worse than the verdict (the worst single verdict is a floor).
 */
export function groupVerdict(claimed: string | null, coverage: Array<Pick<ReviewCoverage, 'status'>>, memberVerdicts: Array<string | null | undefined>): string | null {
  let level = rank(claimed);
  if (level === null) return null;
  for (const verdict of memberVerdicts) level = Math.max(level, rank(verdict) ?? 0);
  if (coverage.some((item) => item.status === 'not-covered')) level = 2;
  else if (coverage.some((item) => item.status === 'partly' || item.status === 'cannot-tell')) level = Math.max(level, 1);
  return VERDICTS[level];
}

/** Reads what the comparing session wrote. A string is the reason it cannot be used. */
export function readSynthesis(
  dir: string,
  group: Pick<ReviewGroup, 'criteria'>,
  members: Array<{ review: Review; run: ReviewRun }>,
): ReviewGroupSynthesis | string {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, 'synthesis.json'), 'utf8'));
  } catch {
    return 'The comparing session did not write a valid synthesis.json.';
  }
  if (rank(typeof raw.verdict === 'string' ? raw.verdict : null) === null) return 'synthesis.json must include a verdict of APPROVE, APPROVE_WITH_CHANGES or REVISE.';
  const text = (value: unknown, limit: number) => String(value ?? '').trim().slice(0, limit);
  const prs = (value: unknown) => (Array.isArray(value) ? value.map((item) => text(item, 200)).filter(Boolean) : []);
  const coverage: ReviewCoverage[] = (Array.isArray(raw.coverage) ? raw.coverage : [])
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((item, index) => ({
      id: text(item.id, 20) || `AC${index + 1}`,
      issue: text(item.issue, 40),
      criterion: text(item.criterion, 1000),
      status: COVERAGE.includes(item.status as ReviewCoverageStatus) ? (item.status as ReviewCoverageStatus) : 'cannot-tell',
      prs: prs(item.prs),
      evidence: text(item.evidence, 3000),
    }))
    .filter((item) => item.criterion);
  if (group.criteria.issues.length && !coverage.length) return 'synthesis.json must say, for each acceptance criterion, which pull requests cover it.';
  const byLabel = new Map(members.map(({ review }) => [label(review), review.id]));
  const findings: ReviewGroupFinding[] = (Array.isArray(raw.findings) ? raw.findings : [])
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !!(item.problem || item.title))
    .map((item, index) => {
      const pr = text(item.pr, 200);
      const named = [pr, ...prs(item.prs)].filter(Boolean);
      const line = Number(item.line);
      return {
        id: text(item.id, 20) || `X${index + 1}`,
        severity: SEVERITIES.includes(item.severity as ReviewGroupFinding['severity']) ? (item.severity as ReviewGroupFinding['severity']) : 'minor',
        title: text(item.title, 140) || text(item.problem, 140),
        problem: text(item.problem ?? item.title, 4000),
        ...(item.fix ? { fix: text(item.fix, 3000) } : {}),
        reviewId: named.map((ref) => byLabel.get(ref)).find((id): id is string => !!id) ?? null,
        prs: named,
        ...(item.file ? { file: text(item.file, 300) } : {}),
        line: Number.isInteger(line) && line > 0 ? line : null,
      };
    });
  const verdict = groupVerdict(String(raw.verdict), coverage, members.map(({ run }) => run.verdict));
  const notice = group.criteria.status === 'skipped' ? criteriaNotice(group.criteria) : '';
  const summary = [notice ? `${notice} The pull requests were not checked against them.` : '', text(raw.summary, 2000)].filter(Boolean).join('\n\n') || null;
  return { verdict, summary, coverage, findings };
}
