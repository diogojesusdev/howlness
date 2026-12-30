import { describe, expect, it } from 'vitest';
import type { ChangeDetail, ChangeRepos, PrComments } from '@howlness/protocol';
import { buildReport, commentSummary, openComments, repoInputs, reportText, specsInput, type RepoFacts, type RepoInput } from '../../src/features/openspec/report.js';
import { changeDigest } from '../../src/features/openspec/digest.js';

const comment = (author: string, over: Record<string, unknown> = {}) => ({
  id: author + Math.random(), author, authorName: author, bot: false, handledBy: null, createdAt: '2026-01-02T00:00:00Z',
  messages: [{ createdAt: '2026-01-02T00:00:00Z' }], ...over,
});
const comments = (items: unknown[], viewer = 'me') => ({ items, viewer }) as unknown as PrComments;

const facts = (over: Partial<RepoFacts> = {}): RepoFacts => ({ comments: null, error: null, checks: null, local: null, specChanged: 0, ...over });
const pr = (over: Record<string, unknown> = {}) => ({ number: 21, title: 'Fix "it"', url: 'https://github.com/acme/app/pull/21', state: 'OPEN', draft: false, review: null, checks: null, ...over });
const repo = (over: Partial<RepoInput> = {}): RepoInput => ({
  name: 'app', self: false, target: null, host: 'github.com', repo: 'acme/app', current: 'change/x', pr: pr() as RepoInput['pr'], facts: facts(), ...over,
});
const detail = { name: 'x', title: 'X', path: 'openspec/changes/x', step: 'Apply', label: 'Apply', tasks: { done: 1, total: 2 }, taskList: null, artifacts: [], review: null, sessions: [], actions: [] } as unknown as ChangeDetail;
const build = (repos: RepoInput[]) => buildReport({ detail, checks: [], branch: 'change/x', repos });

describe('change report: the specs lane', () => {
  const store = (over: Record<string, unknown> = {}) => ({ current: 'change/x', host: 'github.com', repo: 'acme/specs', pr: null, ...over });
  const repos = (over: Record<string, unknown> = {}) => ({ repos: [{ name: 'app', self: false }], store: store(), ...over }) as unknown as ChangeRepos;

  it('reads the store as its own lane, without a pull request, and leaves flags and headline alone', () => {
    const input = specsInput(repos(), 'specs', () => facts({ specChanged: 2, local: { changed: 3, unpushed: 1, behind: 0, lastCommitAt: null } }))!;
    const report = buildReport({ detail, checks: [], branch: 'change/x', repos: [repo()], specs: input });
    expect(report.specs).toMatchObject({ name: 'specs', repo: 'acme/specs', pr: null, changeFiles: 2, local: { changed: 3, unpushed: 1 } });
    expect(report.specs).not.toHaveProperty('flags');
    expect(report.repos.map((item) => item.name)).toEqual(['app']);
    expect(report.headline).toEqual(buildReport({ detail, checks: [], branch: 'change/x', repos: [repo()] }).headline);
  });

  it('is null when a target is the store itself, or when the store has no repo to read', () => {
    expect(specsInput(repos({ repos: [{ name: 'self', self: true }] }), 'specs', () => facts())).toBeNull();
    expect(specsInput(repos({ store: store({ current: null, repo: null }) }), 'specs', () => facts())).toBeNull();
    expect(buildReport({ detail, checks: [], branch: 'change/x', repos: [repo()] }).specs).toBeNull();
  });

  it('keeps the store out of the code repos until it has a pull request', () => {
    expect(repoInputs(repos(), 'specs', () => facts()).map((item) => item.name)).toEqual(['app']);
    const withPr = repos({ store: store({ pr: pr() }) });
    expect(repoInputs(withPr, 'specs', () => facts()).map((item) => item.name)).toEqual(['app', 'specs']);
    expect(specsInput(withPr, 'specs', () => facts())!.pr).toMatchObject({ number: 21 });
  });
});

describe('change report', () => {
  it('counts open comments of other people by author, and the ones newer than the last commit', () => {
    const data = comments([
      comment('alice'), comment('alice'), comment('bob', { messages: [{ createdAt: '2025-12-01T00:00:00Z' }] }),
      comment('me'), comment('carol', { handledBy: 'x' }),
    ]);
    expect(openComments(data)).toHaveLength(3);
    expect(commentSummary(data, '2026-01-01T00:00:00Z')).toEqual({ open: 3, byAuthor: [{ author: 'alice', count: 2 }, { author: 'bob', count: 1 }], sinceLastCommit: 2 });
  });

  it('treats a comment marked addressed as handled, not open, and never flags it', () => {
    const mark = (status: 'addressed' | 'not-addressed') => ({ status, evidence: 'Marked by you', at: '2026-01-02T00:00:00Z', sha: null, manual: true });
    const data = comments([
      comment('alice', { id: 'open' }),
      comment('alice', { id: 'addressed', addressed: mark('addressed') }),
      comment('bob', { id: 'not-addressed', addressed: mark('not-addressed') }),
    ]);
    expect(openComments(data).map((item) => item.id)).toEqual(['open', 'not-addressed']);
    expect(commentSummary(data, '2026-01-01T00:00:00Z')).toEqual({ open: 2, byAuthor: [{ author: 'alice', count: 1 }, { author: 'bob', count: 1 }], sinceLastCommit: 2 });
    const report = build([repo({ facts: facts({ comments: data }) })]);
    expect(report.repos[0]!.comments?.open).toBe(2);
    expect(report.repos[0]!.flags.map((flag) => flag.text)).toEqual(['2 open comments: 1 from alice, 1 from bob']);
    const addressedOnly = comments([comment('alice', { addressed: mark('addressed') })]);
    expect(openComments(addressedOnly)).toEqual([]);
    expect(build([repo({ facts: facts({ comments: addressedOnly }) })]).repos[0]!.flags).toEqual([]);
  });

  it('counts a bot comment like any other open comment, so the report agrees with the comments panel', () => {
    const data = comments([comment('ci-bot', { bot: true }), comment('alice'), comment('me'), comment('bot-done', { bot: true, handledBy: 'resolved' })]);
    expect(openComments(data).map((item) => item.author)).toEqual(['ci-bot', 'alice']);
    expect(commentSummary(data, null)).toMatchObject({ open: 2, byAuthor: [{ author: 'alice', count: 1 }, { author: 'ci-bot', count: 1 }] });
    const report = build([repo({ facts: facts({ comments: data }) })]);
    expect(report.repos[0]!.comments?.open).toBe(2);
    expect(report.repos[0]!.flags.map((flag) => flag.text)).toEqual(['2 open comments: 1 from alice, 1 from ci-bot']);
  });

  it('flags only what needs attention and leaves a healthy repo empty', () => {
    const report = build([
      repo({
        facts: facts({
          checks: [{ name: 'unit', state: 'FAILURE' }, { name: 'lint', state: 'SUCCESS' }],
          comments: comments([comment('alice'), comment('alice'), comment('alice')]),
          local: { changed: 0, unpushed: 2, behind: 0, lastCommitAt: null },
        }),
      }),
      repo({ name: 'docs', repo: 'acme/docs', pr: pr({ number: 7, review: 'approved' }) as RepoInput['pr'], facts: facts({ checks: [{ name: 'lint', state: 'SUCCESS' }], local: { changed: 0, unpushed: 0, behind: 0, lastCommitAt: null } }) }),
    ]);
    const [app, docs] = report.repos;
    expect(app!.flags.map((flag) => flag.text)).toEqual(['CI failing: unit', '3 open comments: 3 from alice', '2 commits not pushed']);
    expect(docs!.flags.map((flag) => flag.text)).toEqual(['Approved']);
    expect(report.headline).toEqual({ tone: 'bad', text: '1 blocker and 2 things to look at' });
  });

  it('says so when nothing needs attention, and when a repo has no pull request', () => {
    expect(build([repo({ pr: pr({ state: 'MERGED' }) as RepoInput['pr'] })]).headline.tone).toBe('ok');
    expect(build([repo({ pr: null })]).repos[0]!.flags).toEqual([{ tone: 'info', text: 'No pull request yet' }]);
  });

  it('names a failing check count when the check names could not be read', () => {
    const report = build([repo({ pr: pr({ checks: { failing: 2, pending: 0, passing: 1 } }) as RepoInput['pr'] })]);
    expect(report.repos[0]!.flags[0]).toEqual({ tone: 'bad', text: 'CI failing: 2 checks' });
  });

  it('shows approvals against what the base branch requires, and the plain count when that is unknown', () => {
    const text = (over: Record<string, unknown>, required?: number | null) => build([repo({
      pr: pr({ review: 'approved', ...over }) as RepoInput['pr'], facts: facts({ requiredApprovals: required }),
    })]).repos[0]!.flags.map((flag) => flag.text);
    const one = [{ login: 'a' }];
    expect(text({ approvers: one }, 2)).toEqual(['Approved 1/2']);
    expect(text({ approvers: [] , review: 'pending' }, 2)).toEqual(['Approvals 0/2']);
    expect(text({ approvers: one }, null)).toEqual(['1 approval']);
    expect(text({ approvers: [{ login: 'a' }, { login: 'b' }] })).toEqual(['2 approvals']);
    expect(text({ approvers: [], review: 'pending' })).toEqual([]);
    expect(text({})).toEqual(['Approved']);
  });

  it('keeps how far a pull request is behind its base in the report', () => {
    const report = build([repo({ facts: facts({ behindBy: 3 }) })]);
    expect(report.repos[0]!.pr?.behindBy).toBe(3);
    expect(build([repo({ facts: facts({ behindBy: null }) })]).repos[0]!.pr?.behindBy).toBeNull();
  });

  it('writes the report as text with the pull request as a chip link, and feeds it to the digest', () => {
    const report = build([repo({ facts: facts({ checks: [{ name: 'unit', state: 'FAILURE' }] }) })]);
    const text = reportText(report);
    expect(text).toContain('[#21](https://github.com/acme/app/pull/21 "Fix \'it\'") open');
    expect(text).toContain('✗ CI failing: unit');
    expect(changeDigest({ detail, checks: [], code: [], report: text })).toContain('CI failing: unit');
    expect(changeDigest({ detail, checks: [], code: [], report: `x${'y'.repeat(3000)}` })).toMatch(/y…\n?/);
  });
});

describe('status snapshots', () => {
  const verifyAt = Date.parse('2026-12-28T00:00:00Z');
  function verified(text: string, changedAt: string | null) {
    return buildReport({
      detail: { ...detail, documents: [{ name: 'verify.md', path: 'verify.md', text, editable: false, etag: '' }] },
      branch: 'change/x', repos: [], verifyAt, code: [{ name: 'app', changedAt, error: null, what: null }],
      checks: [{ name: 'Code review', icon: null, enabled: true, run: { kind: 'never' }, running: null, waitText: null }],
    });
  }

  it('only confirms a canonical pass when every code date is known and current', () => {
    expect(verified('DECISION: PASS', '2026-12-27')).toMatchObject({ verification: 'Passed', codeReview: 'Not run' });
    expect(verified('DECISION: PASS', '2026-12-29').verification).toBe('Stale');
    expect(verified('DECISION: PASS', null).verification).toBe('Unavailable');
    expect(verified('Tests passed', '2026-12-27').verification).toBe('Unavailable');
    expect(verified('DECISION: FAIL', '2026-12-27').verification).toBe('Failed');
  });

  it('keeps missing check data distinct from a passing check and flags truncated comments', () => {
    const data = comments([]);
    data.complete = false;
    const report = build([repo(), repo({ facts: facts({ comments: data, checks: [{ name: 'lint', state: 'SUCCESS' }] }) })]);
    expect(report.repos[0]?.passingChecks).toBeUndefined();
    expect(report.repos[1]).toMatchObject({ passingChecks: 1, commentsIncomplete: true });
  });
});
