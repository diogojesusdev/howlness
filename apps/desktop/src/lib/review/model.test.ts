import { describe, expect, it } from 'vitest';
import type { Finding, Review, ReviewCommentDraft, ReviewGroup, ReviewRun } from '@howlness/protocol';
import { defaultRun, fileChange, fileRows, findingStanding, findingTitle, fromFinding, groupStatus, inDiff, listedFiles, patchMark, placeInline, plainTitle, reviewStatus, sortFindings, titleParts } from './model';

const finding = (over: Partial<Finding> = {}): Finding => ({ id: 'F1', severity: 'major', file: 'a.ts', line: 3, problem: 'The value is lost. It should be kept.', ...over });
const run = (over: Partial<ReviewRun> = {}): ReviewRun => ({ id: 'rv1', reviewId: 'r', kind: 'single', state: 'done', createdAt: '2026-01-01T00:00:00Z', finishedAt: '2026-01-01T00:10:00Z', sessionIds: [], findings: [finding()], ...over });
const review = (over: Partial<Review> = {}): Review => ({ id: 'r', scopeId: 's', number: 1, title: 'T', url: '', host: 'h', repo: 'o/r', createdAt: '', runs: [run()], ...over });
const draft = (over: Partial<ReviewCommentDraft> = {}): ReviewCommentDraft => ({ id: 'd', reviewId: 'r', path: 'a.ts', line: 3, body: 'x', findingId: 'F1', runId: 'rv1', ...over });

const PATCH = ['diff --git a/a.ts b/a.ts', 'index 1..2 100644', '--- a/a.ts', '+++ b/a.ts', '@@ -5,3 +5,4 @@ function one() {', ' five', '-six', '+six!', '+six and a half', ' seven', '@@ -20,2 +21,2 @@', ' twenty', '-old', '+new', ''].join('\n');
const FILE = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`);

describe('findings', () => {
  it('names a finding by its title, else by its first sentence without Markdown', () => {
    expect(findingTitle(finding({ title: '`split` drops quotes' }))).toBe('split drops quotes');
    expect(findingTitle(finding({ problem: '`split()` drops the **quotes** of a path. Then it fails.' }))).toBe('split() drops the quotes of a path');
  });

  it('reads the code in a pull request title', () => {
    expect(titleParts('Split `PAGER` on Windows')).toEqual([{ text: 'Split ', code: false }, { text: 'PAGER', code: true }, { text: ' on Windows', code: false }]);
    expect(plainTitle('Split `PAGER` on `')).toBe('Split PAGER on `');
  });

  it('ties a comment to the finding of its own run only', () => {
    expect(fromFinding(draft(), finding(), run())).toBe(true);
    expect(fromFinding(draft(), finding(), run({ id: 'rv2' }))).toBe(false);
    // Saved before runs were recorded: the same place is enough.
    expect(fromFinding(draft({ runId: null }), finding(), run({ id: 'rv2' }))).toBe(true);
    expect(fromFinding(draft({ runId: null, line: 9 }), finding(), run())).toBe(false);
    // A targeted re-review keeps the ids it was given, and the line may have moved.
    expect(fromFinding(draft(), finding({ line: 8 }), run({ id: 'rv2', focus: [{ kind: 'finding', id: 'F1', path: 'a.ts', line: 3, text: '' }] }))).toBe(true);
  });

  it('says where a finding stands', () => {
    expect(findingStanding(finding(), run(), review(), [])).toBe('open');
    expect(findingStanding(finding(), run(), review(), [draft()])).toBe('added');
    expect(findingStanding(finding(), run(), review({ dismissed: { 'rv1:F1': { at: '' } } }), [])).toBe('dismissed');
    expect(findingStanding(finding(), run(), review({ posted: [{ id: 'p', path: 'a.ts', line: 3, body: '', findingId: 'F1', runId: 'rv1', sha: null, postedAt: '', ghReviewId: null, ghId: null, url: null }] }), [])).toBe('posted');
  });

  it('orders by severity, then as the diff goes', () => {
    const list = [finding({ id: 'n', severity: 'nit', file: 'a.ts' }), finding({ id: 'b2', severity: 'blocker', file: 'b.ts' }), finding({ id: 'b1', severity: 'blocker', file: 'a.ts', line: 9 }), finding({ id: 'b0', severity: 'blocker', file: 'a.ts', line: 1 })];
    expect(sortFindings(list, [{ path: 'a.ts' }, { path: 'b.ts' }]).map((item) => item.id)).toEqual(['b0', 'b1', 'b2', 'n']);
  });

  it('shows the last finished run while a newer one is not done', () => {
    expect(defaultRun([run({ id: 'new', state: 'running' }), run({ id: 'old' })])?.id).toBe('old');
    expect(defaultRun([run({ id: 'only', state: 'error' })])?.id).toBe('only');
  });
});

describe('the rows of a file', () => {
  it('shows a gap where the diff leaves lines out', () => {
    const gaps = fileRows(PATCH).filter((row) => row.kind === 'gap');
    expect(gaps.map((row) => [row.kind === 'gap' && row.from, row.kind === 'gap' && row.to])).toEqual([[1, 4], [9, 20], [23, null]]);
  });

  it('fills an opened gap from the file, with the right numbers on both sides', () => {
    const rows = fileRows(PATCH, FILE, [[9, 20]]);
    const filled = rows.filter((row) => row.kind === 'ctx' && row.newLine! >= 9 && row.newLine! <= 20);
    expect(filled).toHaveLength(12);
    expect(filled[0]).toMatchObject({ text: 'line 9', newLine: 9, oldLine: 8 });
    expect(rows.filter((row) => row.kind === 'gap')).toHaveLength(2);
    expect(rows.at(-1)).toMatchObject({ kind: 'gap', from: 23, to: 30 });
  });

  it('shows only the asked lines of a gap and keeps the rest folded on both sides', () => {
    const rows = fileRows(PATCH, FILE, [[13, 15]]);
    expect(rows.filter((row) => row.kind === 'gap').map((row) => row.kind === 'gap' && [row.from, row.to])).toEqual([[1, 4], [9, 12], [16, 20], [23, 30]]);
    expect(inDiff(rows, 14)).toBe(false);
    expect(inDiff(rows, 6)).toBe(true);
  });

  it('says what happened to the file itself', () => {
    expect(fileChange(PATCH)).toBeNull();
    expect(fileChange('diff --git a/a b/b\nsimilarity index 100%\nrename from a\nrename to b\n')).toEqual({ word: 'renamed', from: 'a' });
    expect(fileChange('diff --git a/n b/n\nnew file mode 100644\n@@ -0,0 +1 @@\n+x')?.word).toBe('new');
  });

  it('has no gaps in a new file', () => {
    expect(fileRows('diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +1,2 @@\n+a\n+b\n').map((row) => row.kind)).toEqual(['add', 'add']);
  });

  it('places items under their line and lists the rest', () => {
    const rows = fileRows(PATCH);
    const placed = placeInline(rows, [
      { kind: 'finding', key: 'f', finding: finding({ line: 6 }) },
      { kind: 'finding', key: 'g', finding: finding({ line: 12 }) },
      { kind: 'draft', key: 'd', draft: draft({ line: 6 }) },
    ]);
    expect([...placed.at.values()].map((list) => list.map((item) => item.key))).toEqual([['f', 'd']]);
    expect(placed.off.map((item) => item.key)).toEqual(['g']);
  });

  it('marks a patch by what it shows, not by its blob names', () => {
    expect(patchMark(PATCH)).toBe(patchMark(PATCH.replace('index 1..2', 'index 3..4')));
    expect(patchMark(PATCH)).not.toBe(patchMark(PATCH.replace('six!', 'six?')));
  });
});

describe('the state of a pull request in the list', () => {
  it('says the one thing that matters now', () => {
    expect(reviewStatus(review({ runs: [] })).text).toBe('Not reviewed');
    expect(reviewStatus(review({ runs: [run({ id: 'x', state: 'running' }), run()] })).text).toBe('Reviewing…');
    expect(reviewStatus(review()).text).toBe('1 finding to check');
    expect(reviewStatus(review({ dismissed: { 'rv1:F1': { at: '' } } })).text).toBe('All findings checked');
    expect(reviewStatus(review({ pendingReview: { id: 1, nodeId: '', url: '', body: '' } })).text).toBe('Not submitted yet');
    const sent = { id: 's', at: '2026-01-02T00:00:00Z', event: 'APPROVE' as const, sha: null, count: 0, inline: 0, url: null, body: '' };
    expect(reviewStatus(review({ submissions: [sent] })).text).toBe('You approved');
    // A newer AI review brings its findings back to the front.
    expect(reviewStatus(review({ submissions: [{ ...sent, at: '2025-12-31T00:00:00Z' }] })).text).toBe('1 finding to check');
  });
});

describe('the state of a Review all group under its band', () => {
  const members = (...states: ReviewGroup['members'][number]['state'][]) => states.map((state, index) => ({ reviewId: `r${index}`, state }));
  it('says how far it is, and what it concluded', () => {
    expect(groupStatus({ state: 'criteria-missing', members: [], synthesis: null })).toMatchObject({ text: 'Jira criteria not read', tone: 'warn' });
    expect(groupStatus({ state: 'reviewing', members: members('done', 'reused', 'running', 'waiting'), synthesis: null })).toEqual({ text: 'Reviewing 2 of 4…', tone: 'live' });
    expect(groupStatus({ state: 'synthesizing', members: members('done'), synthesis: null }).tone).toBe('live');
    expect(groupStatus({ state: 'done', members: members('done'), synthesis: { verdict: 'REVISE', summary: null, coverage: [], findings: [] } })).toEqual({ text: 'Needs changes', tone: 'err' });
    expect(groupStatus({ state: 'done', members: members('done'), synthesis: { verdict: null, summary: null, coverage: [], findings: [] } }).text).toBe('Compared');
    expect(groupStatus({ state: 'interrupted', members: [], synthesis: null }).tone).toBe('warn');
  });
});

describe('listedFiles', () => {
  const of = (id: string, ...jiraKeys: string[]) => ({ id, title: id, headRef: '', jiraKeys });
  const reviews = [of('a', 'AB-1'), of('b', 'AB-1'), of('c', 'AB-2'), of('both', 'AB-1', 'AB-2'), of('x'), of('y')];

  it('keeps the files of the pull requests of the same issue', () => {
    expect(listedFiles(['a'], 'b', reviews)).toEqual(['a', 'b']);
    expect(listedFiles(['a', 'b'], 'a', reviews)).toEqual(['b', 'a']);
    expect(listedFiles(['a', 'c'], 'both', reviews)).toEqual(['a', 'c', 'both']);
  });

  it('folds them away for another issue, or a pull request with none', () => {
    expect(listedFiles(['a', 'b'], 'c', reviews)).toEqual(['c']);
    expect(listedFiles(['a', 'b'], 'x', reviews)).toEqual(['x']);
    expect(listedFiles(['x'], 'y', reviews)).toEqual(['y']);
  });
});
