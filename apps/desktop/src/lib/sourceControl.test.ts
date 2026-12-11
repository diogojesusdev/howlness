import { describe, expect, it } from 'vitest';
import type { PrCommentItem, PullRequest, ScopeGitRepo } from '@howlness/protocol';
import { discussPrompt, handoffPrompt, nextAction, shipRequest, sortComments, userLabel } from './sourceControl';

const repo = (over: Partial<ScopeGitRepo> = {}): ScopeGitRepo => ({
  sessionId: 's1', path: 'C:/wt/feature', branch: 'howl/feature', upstream: 'origin/howl/feature', defaultBranch: 'main',
  ahead: 0, behind: 0, changed: 0, detached: false, unpublished: false, pr: null, host: 'github.com', repo: 'o/ui', ...over,
});
const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 4, title: 'T', url: 'u', draft: false, state: 'OPEN', checks: { passing: 3, failing: 0, pending: 0 }, review: null, ...over,
});

describe('what to do next in a checkout', () => {
  it('follows the path from commit to merge', () => {
    expect(nextAction(repo({ changed: 2 }))?.label).toBe('Commit 2 files');
    expect(nextAction(repo({ unpublished: true, upstream: null }))?.key).toBe('publish');
    expect(nextAction(repo({ ahead: 1 }))?.label).toBe('Push 1 commit');
    expect(nextAction(repo({ behind: 3 }))?.key).toBe('pull');
    expect(nextAction(repo())?.key).toBe('open-pr');
    expect(nextAction(repo({ pr: pr({ checks: { passing: 2, failing: 1, pending: 0 } }) }))?.key).toBe('ci');
    expect(nextAction(repo({ pr: pr({ review: 'changes_requested' }) }))?.key).toBe('changes');
    expect(nextAction(repo({ pr: pr({ unresolved: 2 }) }))?.label).toBe('2 unresolved threads');
    expect(nextAction(repo({ pr: pr({ draft: true }) }))?.key).toBe('ready');
    expect(nextAction(repo({ pr: pr({ checks: { passing: 1, failing: 0, pending: 2 } }) }))?.key).toBe('waiting');
    expect(nextAction(repo({ pr: pr({ review: 'approved' }) }))?.key).toBe('merge');
    expect(nextAction(repo({ pr: pr() }))?.key).toBe('review');
  });

  it('puts a failing check before review comments, and reports merged and closed pull requests', () => {
    expect(nextAction(repo({ pr: pr({ unresolved: 3, checks: { passing: 0, failing: 1, pending: 0 } }) }))?.key).toBe('ci');
    expect(nextAction(repo({ pr: pr({ state: 'MERGED' }) }))).toMatchObject({ key: 'merged', tone: 'ok' });
    expect(nextAction(repo({ pr: pr({ state: 'CLOSED' }) }))).toMatchObject({ key: 'closed', label: 'PR #4 closed' });
  });

  it('never asks to publish or push a default branch, and says when it cannot read git', () => {
    expect(nextAction(repo({ sessionId: null, branch: 'main', upstream: 'origin/main' }))).toBeNull();
    expect(nextAction(repo({ branch: 'main', unpublished: true }))).toBeNull();
    expect(nextAction(repo({ error: 'boom' }))?.tone).toBe('err');
    expect(nextAction(repo({ detached: true, branch: 'detached@abc' }))?.key).toBe('branch');
    // A folder without a GitHub remote has no pull request to open.
    expect(nextAction(repo({ repo: null }))).toBeNull();
  });
});

describe('the commit-and-push request', () => {
  it('commits, pushes and updates an open pull request', () => {
    const ship = shipRequest(repo({ changed: 1, pr: pr() }));
    expect([ship.enabled, ship.label]).toEqual([true, 'Commit, push & update the PR']);
    expect(ship.prompt).toMatch(/^You are in "C:\/wt\/feature", on branch howl\/feature\. Get its work onto GitHub/);
    expect(ship.prompt).toMatch(/commit only the files that belong to this work/);
    expect(ship.prompt).toMatch(/Never push to another branch and never force-push/);
    expect(ship.prompt).toMatch(/pull request #4/);
  });

  it('does not open a pull request on its own, and publishes an unpublished branch', () => {
    const ship = shipRequest(repo({ unpublished: true, upstream: null }));
    expect(ship.label).toBe('Commit & push');
    expect(ship.prompt).toMatch(/skip the commit/);
    expect(ship.prompt).toMatch(/it is not published yet/);
    expect(ship.prompt).toMatch(/do not open one/);
  });

  it('only rewrites the description when everything is pushed', () => {
    const ship = shipRequest(repo({ pr: pr() }));
    expect([ship.enabled, ship.label]).toEqual([true, 'Rewrite the PR description']);
    expect(ship.prompt).toMatch(/Bring the pull request description up to date/);
  });

  it('is off, with the reason, when it cannot or need not run', () => {
    expect(shipRequest(repo()).why).toBe('Nothing to commit or push, and there is no open pull request to describe');
    expect(shipRequest(repo({ changed: 1, branch: 'main' })).why).toBe('This is a default branch: sessions never push it');
    expect(shipRequest(repo({ changed: 1 }), { busy: true }).why).toMatch(/working in this checkout/);
    expect(shipRequest(repo({ changed: 1, detached: true })).enabled).toBe(false);
    expect(shipRequest(repo({ pr: pr({ state: 'MERGED' }) })).enabled).toBe(false);
  });
});

const item = (n: number, over: Partial<PrCommentItem> = {}): PrCommentItem => ({
  id: `T${n}`, n, kind: 'thread', commentId: 100 + n, path: 'src/a.ts', line: n, outdated: false, resolved: false,
  author: 'rev', bot: false, body: `Comment ${n}`, createdAt: null, url: `https://h/pr/4#r${n}`, diffHunk: '',
  messages: [{ author: 'rev', bot: false, body: `Comment ${n}`, createdAt: null, url: null }], handledBy: null, ...over,
});

describe('review comment prompts', () => {
  const ctx = { repo: 'o/ui', pr: { number: 4, title: 'Login' }, branch: 'howl/feature', items: [item(1), item(2, { kind: 'general', path: null, line: null, outdated: false })] };

  it('shows the name of a GitHub user, and the login when there is none', () => {
    expect(userLabel('qxz2fa9', 'Diogo-Jesus')).toBe('Diogo-Jesus');
    expect(userLabel('qxz2fa9', null)).toBe('qxz2fa9');
    expect(userLabel('qxz2fa9', '  ')).toBe('qxz2fa9');
    expect(userLabel('qxz2fa9', 'Jane Doe (jane@example.com)')).toBe('Doe Jane');
    expect(userLabel('Jane Doe (jane@example.com)', null)).toBe('Jane Doe');
    expect(userLabel('github-actions', null)).toBe('github-actions');
    expect(userLabel('qxz2fa9', '(jane@example.com)')).toBe('qxz2fa9');
    expect(userLabel('qxz2fa9', 'Jane Doe (she/her)')).toBe('Jane Doe (she/her)');
    expect(userLabel(null)).toBe('someone');
  });

  it('shows GitHub names as Given Surname without stray commas', () => {
    expect(userLabel('x', 'Esteves Tiago,')).toBe('Tiago Esteves');
    expect(userLabel('x', 'Raposo Joao, (joao@example.com)')).toBe('Joao Raposo');
    expect(userLabel('x', 'Mendanha, Joao')).toBe('Joao Mendanha');
    expect(userLabel('x', 'stopa alder')).toBe('alder stopa');
    expect(userLabel('x', 'Maria de Souza')).toBe('Maria de Souza');
    expect(userLabel('github-actions', null)).toBe('github-actions');
    expect(['Esteves Tiago,', 'stopa alder', 'github-actions'].map((n) => userLabel(n, n.includes(' ') ? n : null)).join(', '))
      .toBe('Tiago Esteves, alder stopa, github-actions');
  });

  it('lists open comments before handled ones', () => {
    const sorted = sortComments([item(1, { handledBy: 'resolved' }), item(3), item(2)]);
    expect(sorted.map((entry) => entry.n)).toEqual([2, 3, 1]);
  });

  it('hands comments to the developer session as untrusted text, without commits or GitHub writes', () => {
    const prompt = handoffPrompt(ctx)!;
    expect(prompt).toMatch(/^Address these 2 review comments on pull request #4 \(Login\) of o\/ui, branch `howl\/feature`/);
    expect(prompt).toContain('### #1 — rev · src/a.ts:1');
    expect(prompt).toContain('### #2 — rev · general comment');
    expect(prompt).toContain('<untrusted reviewer text>\nrev:\n> Comment 1\n</untrusted reviewer text>');
    expect(prompt).toMatch(/Do not commit, push, or reply, react or resolve on GitHub/);
  });

  it('shortens long threads to fit, and gives up when even that is too long', () => {
    const long = item(1, { messages: Array.from({ length: 5 }, (_, index) => ({ author: `p${index}`, bot: false, body: 'x'.repeat(2000), createdAt: null, url: null })) });
    const compact = handoffPrompt({ ...ctx, items: [long] }, 4_000)!;
    expect(compact).toContain('p0:');
    expect(compact).toContain('p4:');
    expect(compact).not.toContain('p2:');
    expect(handoffPrompt({ ...ctx, items: [long] }, 500)).toBeNull();
  });

  it('opens a discussion scoped to the picked comments', () => {
    const prompt = discussPrompt({ ...ctx, items: [item(3)] })!;
    expect(prompt).toMatch(/^I want to talk about one review comment on pull request #4/);
    expect(prompt).toContain('Scope: only the comment #3 below.');
    expect(prompt).toMatch(/## My question/);
  });
});
