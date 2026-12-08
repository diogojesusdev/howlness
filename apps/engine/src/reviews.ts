import fs from 'node:fs';
import path from 'node:path';
import type { DiffFile, Finding, Review, ReviewCommentDraft, ReviewRun } from '@howlness/protocol';
import { paths, shortId } from './paths.js';
import { readJson, writeJson } from './store.js';
import type { ScopeStore } from './scopes.js';
import type { SessionHost } from './sessions.js';
import { parsePrReference, prDiff, prReviewComments, prView, replyToComment, submitReview } from './github.js';

interface StoredReview extends Review {
  scopeId: string;
}

interface ReviewsFile {
  reviews: StoredReview[];
  drafts: ReviewCommentDraft[];
}

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

export class ReviewStore {
  #scopes: ScopeStore;
  #sessions: SessionHost;
  #data: ReviewsFile;

  constructor(scopes: ScopeStore, sessions: SessionHost) {
    this.#scopes = scopes;
    this.#sessions = sessions;
    this.#data = readJson<ReviewsFile>(paths.reviewsIndex(), { reviews: [], drafts: [] });
  }

  #save(): void {
    writeJson(paths.reviewsIndex(), this.#data);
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
    const ref = input.url ? parsePrReference(input.url) : null;
    const host = ref?.host ?? input.host ?? scope.host ?? '';
    const repo = ref?.repo ?? input.repo ?? scope.repo ?? '';
    const number = ref?.number ?? input.number ?? 0;
    if (!host || !repo || !number) throw fail('Give a pull request link like https://host/owner/name/pull/12');
    if (this.#data.reviews.some((item) => item.host === host && item.repo === repo && item.number === number)) {
      throw fail('That pull request is already in the list', 409);
    }
    const pr = await prView({ host, repo, number }).catch(() => null);
    const review: StoredReview = {
      id: shortId('rev'),
      scopeId: input.scopeId,
      host,
      repo,
      number,
      title: pr?.title ?? `${repo}#${number}`,
      url: pr?.url ?? `https://${host}/${repo}/pull/${number}`,
      headSha: pr?.headRefOid ?? null,
      createdAt: new Date().toISOString(),
      runs: [],
    };
    this.#data.reviews.unshift(review);
    this.#save();
    return review;
  }

  remove(id: string): void {
    this.#data.reviews = this.#data.reviews.filter((item) => item.id !== id);
    this.#data.drafts = this.#data.drafts.filter((draft) => draft.reviewId !== id);
    this.#save();
  }

  async diff(id: string): Promise<DiffFile[]> {
    const review = this.get(id);
    return prDiff({ host: review.host, repo: review.repo, number: review.number });
  }

  async comments(id: string) {
    const review = this.get(id);
    return prReviewComments({ host: review.host, repo: review.repo, number: review.number });
  }

  async start(id: string, kind: 'single' | 'complex'): Promise<ReviewRun> {
    const review = this.get(id);
    const scope = this.#scopes.get(review.scopeId);
    if (!scope) throw fail('scope not found', 404);
    const running = review.runs.find((run) => run.state === 'running' || run.state === 'queued');
    if (running) throw fail('A review of this pull request is already running', 409);
    const run: ReviewRun = {
      id: shortId('rv'),
      reviewId: id,
      kind,
      state: 'running',
      createdAt: new Date().toISOString(),
      sessionIds: [],
      judgeSessionId: null,
      findings: [],
      verdict: null,
      error: null,
    };
    review.runs.unshift(run);
    this.#save();
    void this.#execute(review, run).catch((error) => {
      run.state = 'error';
      run.error = error instanceof Error ? error.message : String(error);
      this.#save();
    });
    return run;
  }

  async #execute(review: StoredReview, run: ReviewRun): Promise<void> {
    const scope = this.#scopes.get(review.scopeId);
    if (!scope) throw new Error('scope not found');
    const cwd = await this.#scopes.ensureCwd(scope);
    const base = path.join(paths.reviews(), review.id, run.id);
    fs.mkdirSync(base, { recursive: true });

    const reviewers: Array<{ id: string; out: string }> = [];
    const count = run.kind === 'complex' ? 2 : 1;
    for (let index = 0; index < count; index += 1) {
      const out = path.join(base, count === 1 ? 'review' : `review-${String.fromCharCode(97 + index)}`);
      fs.mkdirSync(out, { recursive: true });
      const prompt = reviewerPrompt(review, out);
      const created = await this.#sessions.create({
        scope,
        title: `${run.kind === 'complex' ? `Reviewer ${String.fromCharCode(65 + index)} · ` : 'Review · '}PR #${review.number}`,
        kind: 'review',
        cwd,
        presetId: 'code-reviewer',
        reviewId: review.id,
        prompt,
        wait: true,
      });
      reviewers.push({ id: created.record.id, out });
      run.sessionIds.push(created.record.id);
      this.#save();
      void created.settled?.catch(() => undefined);
    }

    // Wait for the reviewer sessions to settle before the judge reads their files.
    await Promise.all(reviewers.map((reviewer) => this.#waitForIdle(reviewer.id)));

    if (run.kind === 'complex' && reviewers.length === 2) {
      const judgeOut = path.join(base, 'judge');
      fs.mkdirSync(judgeOut, { recursive: true });
      const judge = await this.#sessions.create({
        scope,
        title: `Judge · PR #${review.number}`,
        kind: 'review',
        cwd,
        presetId: 'default',
        reviewId: review.id,
        prompt: judgePrompt(review, reviewers.map((reviewer) => reviewer.out), judgeOut),
        wait: true,
      });
      run.judgeSessionId = judge.record.id;
      run.sessionIds.push(judge.record.id);
      this.#save();
      await this.#waitForIdle(judge.record.id);
      run.findings = readFindings(judgeOut);
    } else {
      run.findings = reviewers.flatMap((reviewer) => readFindings(reviewer.out));
    }
    run.state = 'done';
    this.#save();
  }

  async #waitForIdle(sessionId: string): Promise<void> {
    const record = this.#sessions.record(sessionId);
    if (!record) return;
    // The session host tracks state; poll briefly until it leaves running/needs.
    for (let attempt = 0; attempt < 1800; attempt += 1) {
      const current = this.#sessions.record(sessionId);
      const summary = current ? this.#sessions.summary(current) : null;
      if (!summary || (summary.state !== 'running' && summary.state !== 'needs')) return;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  findings(reviewId: string, runId: string): Finding[] {
    const review = this.get(reviewId);
    const run = review.runs.find((item) => item.id === runId);
    return run?.findings ?? [];
  }

  drafts(reviewId: string): ReviewCommentDraft[] {
    return this.#data.drafts.filter((draft) => draft.reviewId === reviewId);
  }

  addDraft(reviewId: string, draft: { path: string; line: number; body: string; findingId?: string | null }): ReviewCommentDraft[] {
    this.get(reviewId);
    const value: ReviewCommentDraft = {
      id: shortId('dr'),
      reviewId,
      path: draft.path,
      line: draft.line,
      body: draft.body,
      findingId: draft.findingId ?? null,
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

  async submit(reviewId: string, input: { event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'; body?: string }): Promise<{ url?: string }> {
    const review = this.get(reviewId);
    const drafts = this.drafts(reviewId);
    if (drafts.length === 0 && !input.body?.trim() && input.event === 'COMMENT') {
      throw fail('Write a summary or add line comments before submitting.');
    }
    const result = await submitReview({
      host: review.host,
      repo: review.repo,
      number: review.number,
      submission: {
        event: input.event,
        body: input.body ?? '',
        comments: drafts.map((draft) => ({ path: draft.path, line: draft.line, body: draft.body })),
      },
    });
    this.#data.drafts = this.#data.drafts.filter((draft) => draft.reviewId !== reviewId);
    this.#save();
    return { url: result.html_url };
  }

  async reply(reviewId: string, commentId: number, body: string): Promise<void> {
    const review = this.get(reviewId);
    await replyToComment({ host: review.host, repo: review.repo, number: review.number, commentId, body });
  }
}

function reviewerPrompt(review: StoredReview, outDir: string): string {
  return `Review pull request #${review.number} in ${review.host}/${review.repo}: "${review.title}".\n\n`
    + `Read the change with \`gh pr diff ${review.number} --repo ${review.host}/${review.repo}\` and `
    + `\`gh pr view ${review.number} --repo ${review.host}/${review.repo} --json title,body,files,comments,reviews\`. `
    + 'Read the surrounding code in the working folder for context. The working folder may be on another branch: use the diff as the source of truth for what changed.\n\n'
    + 'Review for correctness first, then risks (data loss, security, concurrency), then missing tests, then maintainability. '
    + 'Do not edit, stage, commit, push or post anything.\n\n'
    + `Write \`findings.json\` in ${outDir} with this shape: `
    + '{ "verdict": "APPROVE" | "APPROVE_WITH_CHANGES" | "REVISE", "findings": [ { "id": "B1", "severity": "blocker" | "major" | "minor" | "nit", "file": "path", "line": 12, "problem": "what is wrong", "fix": "what to do", "code": "optional suggested code" } ] }. '
    + `Also write \`review.md\` there: a short Markdown review ending with a line \`VERDICT: <verdict>\`. `
    + 'Only report findings you are confident about; a wrong finding is worse than a missing one.';
}

function judgePrompt(review: StoredReview, reviewerDirs: string[], outDir: string): string {
  return `You are the judge of a two-reviewer code review of pull request #${review.number} in ${review.host}/${review.repo}: "${review.title}".\n\n`
    + `Reviewer A wrote its findings in ${reviewerDirs[0]}/findings.json and its review in ${reviewerDirs[0]}/review.md.\n`
    + `Reviewer B wrote its findings in ${reviewerDirs[1]}/findings.json and its review in ${reviewerDirs[1]}/review.md.\n\n`
    + `Verify every finding against the real change (\`gh pr diff ${review.number} --repo ${review.host}/${review.repo}\`) and the code in the working folder. `
    + 'Drop findings that are wrong or cannot be verified, and merge the ones that overlap. Keep the dropped ones out of the merged list.\n\n'
    + `Write the merged result to ${outDir}/findings.json with this shape: `
    + '{ "verdict": "APPROVE" | "APPROVE_WITH_CHANGES" | "REVISE", "findings": [ { "id", "severity", "file", "line", "problem", "fix", "code", "reviewers": ["A"|"B"] } ] } '
    + `and a merged review to ${outDir}/review.md ending with \`VERDICT: <verdict>\`. Do not edit any code or post anything.`;
}

function readFindings(dir: string): Finding[] {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'findings.json'), 'utf8')) as {
      findings?: Array<Partial<Finding> & { file?: string; problem?: string }>;
      verdict?: string;
    };
    const list = Array.isArray(raw.findings) ? raw.findings : [];
    return list
      .filter((item) => item && (item.problem || item.file))
      .map((item, index) => ({
        id: String(item.id ?? `F${index + 1}`),
        severity: (['blocker', 'major', 'minor', 'nit', 'info'] as const).includes(item.severity as Finding['severity'])
          ? (item.severity as Finding['severity'])
          : 'minor',
        file: String(item.file ?? ''),
        line: typeof item.line === 'number' ? item.line : null,
        problem: String(item.problem ?? ''),
        fix: item.fix ? String(item.fix) : undefined,
        code: item.code ? String(item.code) : undefined,
        reviewers: Array.isArray(item.reviewers) ? item.reviewers.map(String) : undefined,
      }));
  } catch {
    return [];
  }
}
