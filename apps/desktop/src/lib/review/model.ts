/** What the PR Reviews screen works out from the engine's data: pure, so each rule has a test. */
import type { DiffFile, Finding, PostedReviewComment, Review, ReviewCommentDraft, ReviewGroup, ReviewRun, ReviewThread } from '@howlness/protocol';
import { parsePatch, type DiffRow } from '../fileDiff';
import { markdownPlain } from '../markdownText';
import { reviewAllJiraKeys, type ReviewJiraSource } from '../reviewJira';

export const SEVERITIES: Finding['severity'][] = ['blocker', 'major', 'minor', 'nit', 'info'];
export const ACTIVE_RUN = new Set<ReviewRun['state']>(['queued', 'running']);

/** The words a reviewer's verdict is shown with. */
export const VERDICTS: Record<string, { label: string; tone: 'ok' | 'warn' | 'err' }> = {
  APPROVE: { label: 'Looks good', tone: 'ok' },
  APPROVE_WITH_CHANGES: { label: 'Good, with suggestions', tone: 'warn' },
  REVISE: { label: 'Needs changes', tone: 'err' },
};

/** The one-line name of a finding: the reviewer's own title, else the first sentence of the problem. */
export function findingTitle(finding: Pick<Finding, 'title' | 'problem'>): string {
  const title = finding.title?.trim();
  if (title) return markdownPlain(title);
  const flat = markdownPlain(finding.problem);
  const sentence = /^(.{12,}?[.!?])(?=\s|$)/.exec(flat)?.[1] ?? flat;
  return sentence.replace(/[.\s]+$/, '');
}

/** A pull request's title in pieces, so what its author put in backticks can be drawn as code. */
export function titleParts(title: string): { text: string; code: boolean }[] {
  return title.split(/(`[^`]+`)/).filter(Boolean).map((part) => (/^`[^`]+`$/.test(part) ? { text: part.slice(1, -1), code: true } : { text: part, code: false }));
}

export const plainTitle = (title: string): string => titleParts(title).map((part) => part.text).join('');

/** Whether a draft or posted comment came from this finding. Every run numbers its own findings, so the run counts. */
export function fromFinding(
  item: Pick<ReviewCommentDraft | PostedReviewComment, 'findingId' | 'runId' | 'path' | 'line'>,
  finding: Pick<Finding, 'id' | 'file' | 'line'>,
  run: Pick<ReviewRun, 'id' | 'focus'>,
): boolean {
  if (item.findingId !== finding.id) return false;
  if (item.runId === run.id) return true;
  // A targeted re-review keeps the ids of what it looked at again; comments saved before runs were recorded have none.
  if (run.focus?.length || !item.runId) return item.path === finding.file && (!!run.focus?.length || item.line === (finding.line ?? 1));
  return false;
}

/** Where a finding stands: still to decide, in the review being written, sent to GitHub, or set aside. */
export type Standing = 'open' | 'added' | 'posted' | 'dismissed';

export function findingStanding(
  finding: Finding,
  run: Pick<ReviewRun, 'id' | 'focus'>,
  review: Pick<Review, 'dismissed' | 'posted'>,
  drafts: readonly ReviewCommentDraft[],
): Standing {
  if (review.posted?.some((item) => fromFinding(item, finding, run))) return 'posted';
  if (drafts.some((draft) => !draft.inReplyTo && fromFinding(draft, finding, run))) return 'added';
  return review.dismissed?.[`${run.id}:${finding.id}`] ? 'dismissed' : 'open';
}

/** Findings in the order they are read: by severity, then as the diff goes. */
export function sortFindings(findings: readonly Finding[], files: readonly Pick<DiffFile, 'path'>[]): Finding[] {
  const order = new Map(files.map((file, index) => [file.path, index]));
  const at = (finding: Finding) => order.get(finding.file) ?? Number.MAX_SAFE_INTEGER;
  return [...findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)
    || at(a) - at(b) || (a.line ?? 0) - (b.line ?? 0));
}

/** The run whose findings are shown when the user picked none: the one going on, else the newest that finished. */
export function defaultRun(runs: readonly ReviewRun[]): ReviewRun | null {
  return runs.find((run) => run.state === 'done') ?? runs[0] ?? null;
}

/** A short mark of a patch: a file stays viewed until a push changes what its diff shows. */
export function patchMark(patch: string): string {
  let hash = 5381;
  // The `index a..b` line names blobs, which a rebase can change while the diff reads the same.
  const text = patch.replace(/^index .*$/m, '');
  for (let at = 0; at < text.length; at += 1) hash = ((hash * 33) ^ text.charCodeAt(at)) >>> 0;
  return `${text.length.toString(36)}-${hash.toString(36)}`;
}

/** Lines between two hunks that the diff leaves out. `to` is null after the last hunk, where the file's end is unknown. */
export interface DiffGap { kind: 'gap'; from: number; to: number | null; label: string }
/** A line of the file; `extra` marks one the pull request's diff does not contain (it was unfolded from a gap). */
export type FileLine = DiffRow & { extra?: true };
export type FileRow = FileLine | DiffGap;
/** Lines of the new file, both ends included. */
export type LineRange = [from: number, to: number];

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/**
 * The rows of one file, with a `gap` row where the diff leaves lines out. `lines` (the whole new file, once read) fills
 * the parts of the gaps that `shown` covers.
 */
export function fileRows(patch: string, lines: readonly string[] | null = null, shown: readonly LineRange[] = []): FileRow[] {
  const rows = parsePatch(patch);
  const added = /^new file mode/m.test(patch);
  const deleted = /^deleted file mode/m.test(patch);
  const out: FileRow[] = [];
  let next = 1;
  let oldDelta = 0;
  const gap = (to: number | null, label: string) => {
    const end = to ?? lines?.length ?? null;
    if (end !== null && end < next) return;
    if (!lines || end === null) {
      out.push({ kind: 'gap', from: next, to: end, label });
      return;
    }
    let hidden = 0;
    const close = (last: number) => {
      if (hidden) out.push({ kind: 'gap', from: hidden, to: last, label: last === end ? label : '' });
      hidden = 0;
    };
    for (let line = next; line <= end; line += 1) {
      if (!shown.some(([from, until]) => line >= from && line <= until)) {
        hidden ||= line;
        continue;
      }
      close(line - 1);
      out.push({ kind: 'ctx', text: lines[line - 1] ?? '', newLine: line, oldLine: line + oldDelta, extra: true });
    }
    close(end);
  };
  for (const row of rows) {
    if (row.kind !== 'hunk') {
      out.push(row);
      if (row.newLine !== undefined) next = row.newLine + 1;
      if (row.oldLine !== undefined || row.newLine !== undefined) oldDelta = row.kind === 'add' ? oldDelta - 1 : row.kind === 'del' ? oldDelta + 1 : (row.oldLine ?? 0) - (row.newLine ?? 0);
      continue;
    }
    const hunk = HUNK.exec(row.text);
    if (!hunk || added || deleted) continue;
    const start = Number(hunk[3]) + (hunk[4] === '0' ? 1 : 0);
    gap(start - 1, hunk[5] ?? '');
    next = start;
  }
  if (rows.length && !added && !deleted && rows.some((row) => row.kind !== 'note')) gap(null, '');
  return out;
}

/** Whether the diff itself contains this line of the new file. */
export const inDiff = (rows: readonly FileRow[], line: number): boolean =>
  rows.some((row) => row.kind !== 'gap' && row.newLine === line && !row.extra);

/** What git did to the file besides editing it. */
export function fileChange(patch: string): { word: string; from: string | null } | null {
  const head = patch.slice(0, patch.search(/^@@ /m) >>> 0);
  if (/^new file mode/m.test(head)) return { word: 'new', from: null };
  if (/^deleted file mode/m.test(head)) return { word: 'deleted', from: null };
  const from = /^rename from (.+)$/m.exec(head)?.[1];
  return from ? { word: 'renamed', from } : null;
}

/** What sits under a line of the diff. */
export type InlineItem =
  | { kind: 'finding'; key: string; finding: Finding }
  | { kind: 'thread'; key: string; thread: ReviewThread }
  | { kind: 'draft'; key: string; draft: ReviewCommentDraft };

const lineOf = (item: InlineItem): number | null | undefined => (item.kind === 'finding' ? item.finding.line
  : item.kind === 'thread' ? (item.thread.outdated ? null : item.thread.line) : item.draft.line);

/** Puts each item under the row of its line; the ones whose line is not on screen go to `off`, listed over the code. */
export function placeInline(rows: readonly FileRow[], items: readonly InlineItem[]): { at: Map<number, InlineItem[]>; off: InlineItem[] } {
  const rowOf = new Map<number, number>();
  rows.forEach((row, index) => { if (row.kind !== 'gap' && row.newLine !== undefined) rowOf.set(row.newLine, index); });
  const at = new Map<number, InlineItem[]>();
  const off: InlineItem[] = [];
  for (const item of items) {
    const line = lineOf(item);
    const index = line ? rowOf.get(line) : undefined;
    if (index === undefined) off.push(item);
    else at.set(index, [...(at.get(index) ?? []), item]);
  }
  return { at, off };
}

/** How a pull request reads in the list: the one thing about it that matters now. */
export function reviewStatus(review: Review, drafts: readonly ReviewCommentDraft[] = []): { text: string; tone: '' | 'live' | 'warn' | 'err' | 'ok' } {
  const newest = review.runs[0];
  if (newest && ACTIVE_RUN.has(newest.state)) return { text: 'Reviewing…', tone: 'live' };
  if (newest?.state === 'error') return { text: 'AI review failed', tone: 'err' };
  if (newest?.state === 'interrupted') return { text: 'AI review interrupted', tone: 'warn' };
  const run = defaultRun(review.runs);
  const open = run?.state === 'done' && run.findings ? run.findings.filter((finding) => findingStanding(finding, run, review, drafts) === 'open').length : 0;
  // Once a review of this run was submitted, what is left was left on purpose.
  const submitted = review.submissions?.[0];
  const sent = !!submitted && (!run?.finishedAt || submitted.at > run.finishedAt);
  if (review.pendingReview) return { text: 'Not submitted yet', tone: 'warn' };
  if (sent) return { text: submitted!.event === 'APPROVE' ? 'You approved' : submitted!.event === 'REQUEST_CHANGES' ? 'You requested changes' : 'You commented', tone: 'ok' };
  if (open > 0) return { text: `${open} finding${open === 1 ? '' : 's'} to check`, tone: 'warn' };
  if (run?.state === 'done') return { text: run.findings?.length ? 'All findings checked' : 'No findings', tone: 'ok' };
  return { text: 'Not reviewed', tone: '' };
}

/** How a Jira item's group reads under its band: where "Review all with AI" stands, or what it concluded. */
export function groupStatus(group: Pick<ReviewGroup, 'state' | 'members' | 'synthesis'>): { text: string; tone: '' | 'live' | 'warn' | 'err' | 'ok' } {
  const finished = group.members.filter((member) => ['done', 'reused', 'error', 'stopped'].includes(member.state)).length;
  switch (group.state) {
    case 'criteria-missing': return { text: 'Jira criteria not read', tone: 'warn' };
    case 'reviewing': return { text: `Reviewing ${finished} of ${group.members.length}…`, tone: 'live' };
    case 'synthesizing': return { text: 'Comparing the pull requests…', tone: 'live' };
    case 'error': return { text: 'Comparison failed', tone: 'err' };
    case 'stopped': return { text: 'Stopped', tone: 'warn' };
    case 'interrupted': return { text: 'Interrupted', tone: 'warn' };
    default: {
      const verdict = VERDICTS[group.synthesis?.verdict ?? ''];
      return verdict ? { text: verdict.label, tone: verdict.tone } : { text: 'Compared', tone: 'ok' };
    }
  }
}

/**
 * The pull requests whose files the list shows once `opened` is on screen: it, and the ones of `listed` that share a
 * Jira issue with it. Going to another issue, or to a pull request with none, folds the rest away.
 */
export function listedFiles(listed: string[], opened: string, reviews: readonly (ReviewJiraSource & { id: string })[]): string[] {
  const keys = (id: string) => reviewAllJiraKeys(reviews.find((review) => review.id === id));
  const own = keys(opened);
  return [...listed.filter((id) => id !== opened && keys(id).some((key) => own.includes(key))), opened];
}
