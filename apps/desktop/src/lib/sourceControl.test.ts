import { describe, expect, it } from 'vitest';
import type { PrCommentItem, PullRequest, ScopeGitRepo } from '@howlness/protocol';
import { ADDRESSED_LABELS, discussPrompt, handoffPrompt, isAddressedComment, isOpenComment, nextAction, rewriteRequest, sortComments, sourceColumns, sourceWarnings, userLabel } from './sourceControl';

const repo = (over: Partial<ScopeGitRepo> = {}): ScopeGitRepo => ({
  sessionId: 's1', path: 'C:/wt/feature', branch: 'howl/feature', upstream: 'origin/howl/feature', defaultBranch: 'main',
  ahead: 0, behind: 0, changed: 0, detached: false, unpublished: false, pr: null, host: 'github.com', repo: 'o/ui', ...over,
});
const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 4, title: 'T', url: 'u', draft: false, state: 'OPEN', checks: { passing: 3, failing: 0, pending: 0 }, review: null, ...over,
});

describe('source control header names', () => {
  it('shortens the change targets together without replacing their checkout names or keys', () => {
    const checkout = repo({ path: 'C:/wt/feature', repo: null });
    const folders = sourceColumns('store', [repo({ repo: 'owner/spec-store', sessionId: null })], [
      { name: 'Remote alias', remoteRepo: 'owner/widget-planning-ui', self: false, scopeId: 'ui', dir: null, note: null, repo: null, pr: pr() },
      { name: 'C:\\repos\\widget-planning-api\\', remoteRepo: null, self: false, scopeId: null, dir: checkout.path, note: null, repo: checkout, pr: null },
    ]);
    expect(folders.map(({ displayName }) => displayName)).toEqual(['spec-store · specs', 'ui', 'api']);
    expect(folders[1]).toMatchObject({ key: 'change:Remote alias', name: 'Remote alias', scopeId: 'ui', remoteRepo: 'owner/widget-planning-ui', pr: pr() });
    expect(folders[2]).toMatchObject({ scopeId: 'store', checkout: 'dir:C:/wt/feature', repo: checkout });
  });

  it('keeps branch qualifiers when showing multiple checkouts outside a change', () => {
    const first = repo({ repo: 'owner/widget-planning-ui', branch: 'main' });
    const second = repo({ repo: null, path: 'C:\\wt\\local-project\\', branch: 'feat/scm' });
    expect(sourceColumns('scope', [first, second], null).map(({ displayName }) => displayName))
      .toEqual(['widget-planning-ui · main', 'local-project · feat/scm']);
  });

  it('keeps the repo columns of a change\'s code repos', () => {
    const columns = sourceColumns('store', [repo({ repo: 'owner/spec-store', sessionId: null })], [
      { name: 'widget-aggregator', remoteRepo: 'owner/widget-aggregator', self: false, scopeId: 'agg', dir: null, note: null, repo: null, pr: null },
      { name: 'widget-planning-ui', remoteRepo: 'owner/widget-planning-ui', self: false, scopeId: 'ui', dir: null, note: null, repo: null, pr: null },
    ]);
    expect(columns.map((column) => column.key)).toEqual(['specs', 'change:widget-aggregator', 'change:widget-planning-ui']);
    expect(columns.slice(1).map((column) => column.remoteRepo)).toEqual(['owner/widget-aggregator', 'owner/widget-planning-ui']);
  });

  it('shows a repo the change names twice (its folder and its owner/name, or one checkout) in one column', () => {
    const checkout = repo({ path: 'C:/clones/owner/widget-ui', sessionId: null });
    const columns = sourceColumns('store', [repo({ repo: 'owner/spec-store', sessionId: null })], [
      { name: 'widget-ui', remoteRepo: 'owner/widget-ui', self: false, scopeId: 'f-ui', dir: 'C:/clones/owner/widget-ui', note: null, repo: checkout, pr: null },
      { name: 'widget-api', remoteRepo: 'owner/widget-api', self: false, scopeId: 'api', dir: 'C:/wt/api', note: null, repo: null, pr: null },
      { name: 'widget-ui', remoteRepo: 'Owner/Widget-UI', self: false, scopeId: 'r-ui', dir: null, note: null, repo: null, pr: null },
      { name: 'api again', remoteRepo: null, self: false, scopeId: 'api2', dir: 'c:/wt/api/', note: null, repo: null, pr: null },
    ]);
    expect(columns.map((column) => column.key)).toEqual(['specs', 'change:widget-ui', 'change:widget-api']);
    expect(columns[1]).toMatchObject({ scopeId: 'f-ui', repo: checkout });
  });
});

describe('workspace source control warnings', () => {
  it('shows each kind once across checkouts and ignores closed PRs and unreadable checkouts', () => {
    const blocked = pr({ hasOpenComments: true, checks: { passing: 0, failing: 1, pending: 0 } });
    const working = repo({ changed: 2, ahead: 1, pr: blocked });
    expect(sourceWarnings(sourceColumns('scope', [working, { ...working, sessionId: 's2' }], null)).map((item) => item.icon))
      .toEqual(['message-square', 'circle-x', 'circle-dot', 'arrow-up']);
    expect(sourceWarnings(sourceColumns('scope', [
      repo({ pr: { ...blocked, state: 'MERGED' }, unpublished: true, repo: null }),
      repo({ sessionId: 's2', changed: 1, ahead: 1, error: 'unreadable' }),
    ], null))).toEqual([]);
  });

  it('warns about a conflicting PR first, and never for a closed one', () => {
    const conflicting = repo({ pr: pr({ conflict: true, hasOpenComments: true, checks: { passing: 0, failing: 1, pending: 0 } }) });
    expect(sourceWarnings(sourceColumns('scope', [conflicting], null)).map((item) => [item.icon, item.label, item.tone]))
      .toEqual([['triangle-alert', 'Merge conflicts', 'err'], ['message-square', 'Open review comments', 'warn'], ['circle-x', 'Failing CI checks', 'err']]);
    expect(sourceWarnings(sourceColumns('scope', [repo({ pr: pr({ conflict: true, state: 'MERGED' }) })], null))).toEqual([]);
  });

  it('includes an associated PR that has no local checkout and a specs checkout with local changes', () => {
    const changePr = pr({ hasOpenComments: true, approvers: [{ login: 'alex' }] });
    const columns = sourceColumns('scope', [repo({ sessionId: null, changed: 1 })], [{
      name: 'code repo', remoteRepo: null, self: false, scopeId: null, dir: null, repo: null, note: 'No worktree', pr: changePr,
    }]);
    expect(columns.map((column) => column.pr)).toEqual([null, changePr]);
    expect(sourceWarnings(columns).map((item) => item.icon)).toEqual(['message-square', 'circle-dot', 'git-pull-request']);
  });

  it('also warns about commits to pull and a branch without a pull request (they left the workspace header)', () => {
    const open = pr();
    expect(sourceWarnings(sourceColumns('scope', [repo({ behind: 2, pr: open })], null)).map((item) => item.label)).toEqual(['Commits to pull']);
    expect(sourceWarnings(sourceColumns('scope', [repo({ pr: null })], null)).map((item) => item.label)).toEqual(['Branch without a pull request']);
    // The default branch needs no pull request, and a checkout with no GitHub remote cannot have one.
    expect(sourceWarnings(sourceColumns('scope', [repo({ branch: 'main', pr: null })], null))).toEqual([]);
    expect(sourceWarnings(sourceColumns('scope', [repo({ repo: null, pr: null })], null))).toEqual([]);
  });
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

  it('asks for the merge conflicts first, before failing checks, reviews or a merge', () => {
    expect(nextAction(repo({ pr: pr({ conflict: true }) }))).toMatchObject({ key: 'conflict', label: 'Resolve the merge conflicts', tone: 'err' });
    // A conflict blocks the merge whatever the rest says: it also changes the tree the checks ran on.
    expect(nextAction(repo({ pr: pr({ conflict: true, checks: { passing: 0, failing: 2, pending: 0 }, review: 'changes_requested', unresolved: 1, draft: true }) }))?.key).toBe('conflict');
    expect(nextAction(repo({ pr: pr({ conflict: true, review: 'approved' }) }))?.key).toBe('conflict');
    // A PR that merges cleanly or whose mergeability GitHub has not worked out yet keeps the usual path.
    expect(nextAction(repo({ pr: pr({ conflict: undefined, review: 'approved' }) }))?.key).toBe('merge');
    expect(nextAction(repo({ pr: pr({ state: 'MERGED', conflict: true }) }))?.key).toBe('merged');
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

describe('the rewrite-the-PR-description request', () => {
  it('starts on the pr-description skill and never asks for a commit or a push', () => {
    const ask = rewriteRequest(repo({ pr: pr() }));
    expect([ask.enabled, ask.label, ask.skill, ask.warnings]).toEqual([true, 'Rewrite the PR description', 'pr-description', []]);
    expect(ask.prompt).toMatch(/^Use the pr-description skill to rewrite the title and the description of pull request #4/);
    expect(ask.prompt).toMatch(/gh pr diff/);
    expect(ask.prompt).toMatch(/Do not edit files, commit, push/);
    expect(ask.prompt).not.toMatch(/Not on the pull request yet/);
  });

  it('warns, without acting, about work the pull request does not have', () => {
    const ask = rewriteRequest(repo({ changed: 2, ahead: 3, pr: pr() }));
    expect(ask.enabled).toBe(true);
    expect(ask.warnings).toEqual(['2 files not committed', '3 commits not pushed']);
    expect(ask.prompt).toMatch(/Not on the pull request yet: 2 files not committed; 3 commits not pushed\. Do not describe that work and do not commit or push it/);
    expect(rewriteRequest(repo({ unpublished: true, upstream: null, pr: pr() })).warnings).toEqual(['the branch is not published']);
  });

  it('is off, with the reason, when there is no open pull request to describe', () => {
    expect(rewriteRequest(repo()).why).toBe('There is no open pull request to describe');
    expect(rewriteRequest(repo({ changed: 1 })).enabled).toBe(false);
    expect(rewriteRequest(repo({ pr: pr({ state: 'MERGED' }) })).enabled).toBe(false);
    expect(rewriteRequest(repo({ branch: 'main', pr: pr() })).why).toMatch(/default branch/);
    expect(rewriteRequest(repo({ detached: true, pr: pr() })).enabled).toBe(false);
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
    expect(userLabel('u1234ab', 'Ada-Lovelace')).toBe('Ada-Lovelace');
    expect(userLabel('u1234ab', null)).toBe('u1234ab');
    expect(userLabel('u1234ab', '  ')).toBe('u1234ab');
    expect(userLabel('u1234ab', 'Jane Doe (jane@example.com)')).toBe('Doe Jane');
    expect(userLabel('Jane Doe (jane@example.com)', null)).toBe('Jane Doe');
    expect(userLabel('github-actions', null)).toBe('github-actions');
    expect(userLabel('u1234ab', '(jane@example.com)')).toBe('u1234ab');
    expect(userLabel('u1234ab', 'Jane Doe (she/her)')).toBe('Jane Doe (she/her)');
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

  it('lists open comments before handled ones, including addressed ones', () => {
    const sorted = sortComments([item(1, { handledBy: 'resolved' }), item(3), item(2)]);
    expect(sorted.map((entry) => entry.n)).toEqual([2, 3, 1]);
    const addressed = { status: 'addressed' as const, evidence: 'Marked by you', at: '2026-01-01T00:00:00Z', sha: null, manual: true };
    expect(sortComments([item(1, { addressed }), item(2), item(3)]).map((entry) => entry.n)).toEqual([2, 3, 1]);
  });

  it('treats an addressed comment as handled, not open, with plain-word labels', () => {
    const mark = (status: 'addressed' | 'not-addressed') => ({ status, evidence: 'Marked by you', at: '2026-01-01T00:00:00Z', sha: null, manual: true });
    expect(ADDRESSED_LABELS).toEqual({ addressed: 'Addressed', 'not-addressed': 'Not addressed' });
    expect(isOpenComment(item(1))).toBe(true);
    expect(isOpenComment(item(1, { addressed: mark('not-addressed') }))).toBe(true);
    expect(isOpenComment(item(1, { addressed: mark('addressed') }))).toBe(false);
    expect(isOpenComment(item(1, { handledBy: 'resolved' }))).toBe(false);
    expect(isAddressedComment(item(1, { addressed: mark('addressed') }))).toBe(true);
    expect(isAddressedComment(item(1, { addressed: mark('not-addressed') }))).toBe(false);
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
