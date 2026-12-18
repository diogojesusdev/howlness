import { describe, expect, it } from 'vitest';
import type { ChangeDetail, PrComments } from '@howlness/protocol';
import { buildReport, commentSummary, openComments, reportText, type RepoFacts, type RepoInput } from '../../src/features/openspec/report.js';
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

describe('change report', () => {
  it('counts open comments of other people by author, and the ones newer than the last commit', () => {
    const data = comments([
      comment('alice'), comment('alice'), comment('bob', { messages: [{ createdAt: '2025-12-01T00:00:00Z' }] }),
      comment('me'), comment('ci', { bot: true }), comment('carol', { handledBy: 'x' }),
    ]);
    expect(openComments(data)).toHaveLength(3);
    expect(commentSummary(data, '2026-01-01T00:00:00Z')).toEqual({ open: 3, byAuthor: [{ author: 'alice', count: 2 }, { author: 'bob', count: 1 }], sinceLastCommit: 2 });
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
