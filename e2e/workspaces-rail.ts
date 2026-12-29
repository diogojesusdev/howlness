import { expect, type Page } from '@playwright/test';
import type { AppState, Scope, SessionSummary } from '@howlness/protocol';

/**
 * A click on a workspace row opens the workspace's Workspace Master (dd6a1eb). These specs fake their workspaces in
 * /api/state, which the engine does not know, so each gets a Workspace Master in the faked state and an empty chat: the
 * row then opens it as it would a real one, instead of asking the engine to start one for a scope it has never seen.
 */
function fakeWorkspaceMasters(scopes: Scope[]): SessionSummary[] {
  return scopes.map((scope) => ({
    id: `orch-${scope.id}`, scopeId: scope.id, title: 'Workspace Master', kind: 'workspace-master', state: 'idle',
    createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z', archivedAt: null, cwd: scope.path,
    costUsd: 0, tokens: 0, plan: { goal: null, todos: [] },
  } as unknown as SessionSummary));
}

const EMPTY_CHAT = {
  items: [], questions: [], approvals: [], subagents: [], metrics: {
    contextTokens: 0, contextWindow: null, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
    cacheWriteTokens: 0, compactions: 0, costUsd: 0, credits: null, model: null, thinking: null,
  },
};

async function routeFakeWorkspaceMasters(page: Page): Promise<void> {
  await page.route(/\/api\/sessions\/orch-[^/]+\/chat$/, (route) => route.fulfill({ json: EMPTY_CHAT }));
  // The workspaces of these checks exist only in the faked state: the engine answers 404 for what a workspace page
  // reads on open, and the console check counts every 404. Empty answers stand in for them.
  const empty: Record<string, unknown> = {
    artifacts: { artifacts: [], deleted: [] },
    memory: { memories: [], max: 0, maxText: 0, priorities: [] },
    terminals: [],
  };
  await page.route(/\/api\/scopes\/[^/]+\/(artifacts|memory|terminals)$/, (route) => {
    const kind = new URL(route.request().url()).pathname.split('/').pop()!;
    return route.request().method() === 'GET' ? route.fulfill({ json: empty[kind] }) : route.fallback();
  });
}

export async function checkWorkspaceMasterPulse(page: Page): Promise<void> {
  const stamp = '2026-12-01T09:00:00.000Z';
  const scope: Scope = {
    id: 'delegation-workspace', label: 'Release workspace', kind: 'folder',
    path: process.env.E2E_WORKSPACE!, addedAt: stamp,
  };
  const lead: SessionSummary = {
    ...fakeWorkspaceMasters([scope])[0], requestAt: stamp, lastTurnEndedAt: stamp,
  };
  const child: SessionSummary = {
    id: 'release-notes', scopeId: scope.id, title: 'Write release notes', kind: 'work', state: 'running',
    createdAt: stamp, updatedAt: stamp, cwd: scope.path, costUsd: 0, tokens: 0, launchedBy: lead.id,
  };
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript((id) => {
    localStorage.setItem('howlness.scope', id);
    localStorage.setItem('howlness.rail.expanded', JSON.stringify({ [id]: true }));
  }, scope.id);
  await page.route('**/api/state', async (route) => {
    // A poll the page cancelled (this helper reloads) has no response to read: the request ends, it does not fail.
    const response = await route.fetch().catch(() => null);
    const state = response ? await response.json().catch(() => null) as AppState | null : null;
    if (!state) {
      await route.abort().catch(() => undefined);
      return;
    }
    await route.fulfill({ json: { ...state, scopes: [scope], sessions: [lead, child] } }).catch(() => undefined);
  });
  await routeFakeWorkspaceMasters(page);
  await page.route(`**/api/scopes/${scope.id}/git`, (route) => route.fulfill({ json: { repos: [] } }));
  await page.goto('/');

  const card = page.getByRole('button', { name: `Open the Workspace Master of ${scope.label}` });
  const delegated = page.getByRole('button', { name: `Open ${child.title}`, exact: true });
  await expect(delegated.locator('.ws-status')).toHaveCSS('animation-name', 'run-pulse');
  await expect(card).toHaveAttribute('title', /Orchestrating… Write release notes/);
  await expect(card.locator('.ws-status.running')).toHaveCount(0);

  lead.state = 'running';
  await page.reload();
  await expect(card.locator('.ws-status')).toHaveCSS('animation-name', 'run-pulse');

  lead.hasQuestions = true;
  lead.awaitsApproval = true;
  await page.reload();
  await expect(card.getByRole('img', { name: 'Waiting for you to allow a tool' })).toBeVisible();
  await expect(card.locator('.ws-status.running')).toHaveCount(0);
}

export async function checkReviewSessions(page: Page, screenshotPath?: string): Promise<void> {
  const scope: Scope = {
    id: 'review-workspace', label: 'Review workspace', kind: 'folder',
    path: process.env.E2E_WORKSPACE!, addedAt: new Date().toISOString(),
  };
  const scopes = [scope, ...[1, 2, 3].map((index) => ({
    ...scope, id: `other-${index}`, label: `Other workspace ${index}`,
  }))];
  const session = (id: string, title: string, kind: SessionSummary['kind'], archivedAt: string | null = null): SessionSummary => ({
    id, scopeId: scope.id, title, kind, state: kind === 'review' && !archivedAt ? 'running' : 'idle',
    createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z',
    archivedAt, cwd: scope.path, costUsd: 0, tokens: 0, plan: { goal: null, todos: [] },
  } as SessionSummary);
  const sessions = [
    session('review-1', 'Review PR 42', 'review'),
    session('old-review', 'Old review', 'review', '2026-12-02T10:00:00.000Z'),
    session('other', 'Ordinary session', 'work'),
    { ...session('review-only', 'Review only', 'review'), scopeId: 'other-1', state: 'idle' },
  ];
  await page.addInitScript(() => {
    localStorage.setItem('howlness.scope', 'review-workspace');
    localStorage.setItem('howlness.rail.expanded', JSON.stringify({ 'review-workspace': true }));
  });
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const state: AppState = await response.json();
    await route.fulfill({ json: { ...state, scopes, sessions: [...sessions, ...fakeWorkspaceMasters(scopes)] } });
  });
  await routeFakeWorkspaceMasters(page);
  await page.route('**/api/scopes/review-workspace/git', (route) => route.fulfill({ json: { repos: [] } }));
  await page.route('**/api/scopes/review-workspace/artifacts', (route) => route.fulfill({ json: { artifacts: [], deleted: [] } }));
  await page.route(/\/api\/sessions\/(?:review-1|other)\/chat$/, (route) => route.fulfill({ json: {
    items: [], questions: [], approvals: [], subagents: [], metrics: {
      contextTokens: 0, contextWindow: null, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
      cacheWriteTokens: 0, compactions: 0, costUsd: 0, credits: null, model: null, thinking: null,
    },
  } }));
  await page.reload();
  const list = page.getByRole('list', { name: 'Sessions in Review workspace' });
  const reviews = list.getByRole('button', { name: 'PR reviews 1' });
  const archived = list.getByRole('button', { name: 'Archived 1' });
  await expect(reviews).toHaveAttribute('aria-expanded', 'true');
  await expect(archived).toBeVisible();
  expect((await reviews.boundingBox())!.y).toBeLessThan((await archived.boundingBox())!.y);
  await expect(list.getByRole('button', { name: 'Review PR 42', exact: true })).toBeVisible();
  await expect(list.locator('.hz-sess', { hasText: 'Review PR 42' }).locator('.ws-status.running')).toBeVisible();
  if (screenshotPath) await page.screenshot({ path: screenshotPath });
  await list.getByRole('button', { name: 'Review PR 42', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review PR 42', exact: true })).toBeVisible();
  await reviews.click();
  await expect(list.getByRole('button', { name: 'Review PR 42', exact: true })).toHaveCount(0);
  await archived.click();
  await expect(list.getByRole('button', { name: 'Old review', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Show sessions in Other workspace 1' }).click();
  await expect(page.getByRole('list', { name: 'Sessions in Other workspace 1' }).getByRole('button', { name: 'PR reviews 1' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Search workspaces and sessions' }).fill('PR 42');
  await expect(list.getByRole('button', { name: 'Review PR 42', exact: true })).toBeVisible();
  await expect(list.getByRole('button', { name: 'Ordinary session', exact: true })).toHaveCount(0);
}

/**
 * The rail's multi-select reaches the PR review rows: the hover checkbox, the tick in select mode, and a bulk bar that
 * counts them. A workspace whose only sessions are reviews can enter select mode, and so can No workspace.
 */
export async function checkReviewSessionSelection(page: Page, screenshotPath?: string): Promise<void> {
  const stamp = '2026-12-01T10:00:00.000Z';
  const scope: Scope = {
    id: 'review-select', label: 'Select workspace', kind: 'folder', path: process.env.E2E_WORKSPACE!, addedAt: stamp,
  };
  const onlyReviews: Scope = { ...scope, id: 'reviews-only', label: 'Reviews only workspace' };
  // The app's own folder: its sessions are the rail's "No workspace" section.
  const own: Scope = { ...scope, id: 'own-select', label: 'Scratch', path: `${process.env.E2E_WORKSPACE!}\\own`, internal: true };
  const scopes = [scope, onlyReviews, own];
  const session = (
    id: string, scopeId: string, title: string, kind: SessionSummary['kind'], archivedAt: string | null = null,
  ): SessionSummary => ({
    id, scopeId, title, kind, state: 'idle', createdAt: stamp, updatedAt: stamp, archivedAt,
    cwd: process.env.E2E_WORKSPACE!, costUsd: 0, tokens: 0, plan: { goal: null, todos: [] },
  } as SessionSummary);
  const sessions = [
    session('select-review', scope.id, 'Review PR 77', 'review'),
    session('select-live', scope.id, 'Ordinary session', 'work'),
    session('only-review', onlyReviews.id, 'Lonely review', 'review'),
    session('own-live', own.id, 'Scratch session', 'work'),
    session('own-review', own.id, 'Scratch review', 'review'),
  ];
  // The bulk actions act on faked sessions the engine has never heard of: record what they ask for, answer ok.
  const calls: string[] = [];
  const idOf = (url: string): string => new URL(url).pathname.split('/')[3];
  await page.route(/\/api\/sessions\/[^/]+\/archive$/, (route) => {
    calls.push(`archive:${idOf(route.request().url())}`);
    return route.fulfill({ json: { ok: true } });
  });
  await page.route(/\/api\/sessions\/[^/]+$/, (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    calls.push(`delete:${idOf(route.request().url())}`);
    return route.fulfill({ json: { ok: true } });
  });
  await page.addInitScript((id) => {
    localStorage.setItem('howlness.scope', id);
    localStorage.setItem('howlness.rail.expanded', JSON.stringify({ [id]: true }));
    localStorage.setItem('howlness.rail.noWorkspace', '1');
  }, scope.id);
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const state: AppState = await response.json();
    await route.fulfill({ json: {
      ...state, scopes,
      sessions: [...sessions, ...fakeWorkspaceMasters(scopes.filter((entry) => !entry.internal))],
    } });
  });
  await routeFakeWorkspaceMasters(page);
  // These workspaces exist only in the faked state: the engine does not know them, and a read of one is a 404 toast.
  await page.route(/\/api\/scopes\/[^/]+\/git$/, (route) => route.fulfill({ json: { repos: [] } }));
  await page.route(/\/api\/sessions\/[^/]+\/chat$/, (route) => route.fulfill({ json: EMPTY_CHAT }));
  await page.reload();

  const node = page.locator('li.hz-scope-node', { hasText: 'Select workspace' }).first();
  const list = node.locator('ul.hz-sess-list').first();
  const fold = list.getByRole('button', { name: 'PR reviews 1' });
  const reviewRow = list.locator('.hz-sess', { hasText: 'Review PR 77' });
  const enterSelectMode = async () => {
    // The ⋯ is a sliver until the row is hovered, which is what a reader does before reaching for it.
    await node.locator('button.hz-scope').first().hover();
    await node.locator('.hz-scope-more').click();
    await page.getByRole('menuitem', { name: 'Select sessions' }).click();
  };

  // The hover checkbox sits on a review row as on any other, and the row's own mark steps aside for it.
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await reviewRow.hover();
  await expect(reviewRow.locator('.hz-sess-pick')).toHaveCSS('opacity', '1');
  await expect(reviewRow.locator('.hz-sess-mark')).toHaveCSS('visibility', 'hidden');
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'false');

  // Entering select mode opens the folded group instead of ticking rows nobody can see.
  await enterSelectMode();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  const checkbox = reviewRow.getByRole('checkbox', { name: /Review PR 77/ });
  await expect(checkbox).toBeVisible();
  await checkbox.click();
  await expect(node.locator('.hz-bulk-count')).toHaveText('1 selected');
  if (screenshotPath) await page.screenshot({ path: screenshotPath });
  // All, Archive and Delete cover the rows the workspace lists: its own sessions and its reviews.
  await node.locator('.hz-bulk-link').click();
  await expect(node.locator('.hz-bulk-count')).toHaveText('2 selected');
  await expect(checkbox).toHaveAttribute('aria-checked', 'true');
  // Folding the group again takes its rows out of the selection, rather than counting a row off screen.
  await fold.click();
  await expect(node.locator('.hz-bulk-count')).toHaveText('1 selected');
  await fold.click();
  await node.locator('.hz-bulk-link').click();
  await expect(node.locator('.hz-bulk-count')).toHaveText('2 selected');
  await node.locator('.hz-bulk-archive').click();
  await expect.poll(() => calls.filter((call) => call.startsWith('archive:')).sort())
    .toEqual(['archive:select-live', 'archive:select-review']);
  await expect(node.locator('.hz-bulk')).toHaveCount(0);

  await enterSelectMode();
  await reviewRow.getByRole('checkbox', { name: /Review PR 77/ }).click();
  await expect(node.locator('.hz-bulk-count')).toHaveText('1 selected');
  await node.locator('.hz-bulk-delete').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(() => calls.filter((call) => call.startsWith('delete:'))).toEqual(['delete:select-review']);
  // The bar closes after the delete and the list under it moves up: hover the next workspace only once it has.
  await expect(node.locator('.hz-bulk')).toHaveCount(0);

  // A workspace holding nothing but a review session can still be selected from.
  const only = page.locator('li.hz-scope-node', { hasText: 'Reviews only workspace' }).first();
  await only.locator('button.hz-scope').first().hover();
  await only.locator('.hz-scope-more').click();
  await page.getByRole('menuitem', { name: 'Select sessions' }).click();
  const onlyRow = only.locator('.hz-sess', { hasText: 'Lonely review' });
  await expect(onlyRow.getByRole('checkbox', { name: /Lonely review/ })).toBeVisible();
  await onlyRow.locator('.hz-sess-open').click();
  await expect(only.locator('.hz-bulk-count')).toHaveText('1 selected');
  await only.locator('.hz-bulk-cancel').click();

  // No workspace: its bar counts its PR reviews too, and its own pick button starts the mode.
  const none = page.locator('li.hz-none');
  const ownRow = none.locator('.hz-sess', { hasText: 'Scratch session' });
  await ownRow.hover();
  await ownRow.locator('.hz-sess-pick').click();
  await expect(none.getByRole('button', { name: 'PR reviews 1' })).toHaveAttribute('aria-expanded', 'true');
  await expect(none.locator('.hz-bulk-count')).toHaveText('1 selected');
  await none.locator('.hz-bulk-link').click();
  await expect(none.locator('.hz-bulk-count')).toHaveText('2 selected');
  await expect(none.locator('.hz-sess', { hasText: 'Scratch review' }).getByRole('checkbox')).toHaveAttribute('aria-checked', 'true');
  await none.locator('.hz-bulk-cancel').click();
  await expect(none.locator('.hz-bulk')).toHaveCount(0);
}

export async function checkWorkspaceRename(page: Page, screenshotPath?: string): Promise<void> {
  const scope: Scope = {
    id: 'rename-workspace', label: 'Rename workspace', kind: 'folder',
    path: process.env.E2E_WORKSPACE!, addedAt: new Date().toISOString(),
  };
  const saved: string[] = [];
  await page.addInitScript(() => localStorage.setItem('howlness.scope', 'rename-workspace'));
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const state: AppState = await response.json();
    await route.fulfill({ json: { ...state, scopes: [scope], sessions: fakeWorkspaceMasters([scope]) } });
  });
  await routeFakeWorkspaceMasters(page);
  await page.route('**/api/scopes/rename-workspace/git', (route) => route.fulfill({ json: { repos: [] } }));
  await page.route('**/api/scopes/rename-workspace/rename', async (route) => {
    const { label }: { label: string } = route.request().postDataJSON();
    saved.push(label);
    scope.label = label;
    await route.fulfill({ json: scope });
  });
  await page.reload();
  const header = page.locator('button.hz-scope');
  await header.dblclick();
  await expect(page.getByRole('textbox', { name: 'Name of Rename workspace', exact: true })).toHaveCount(0);
  const start = async () => {
    // The ⋯ is a 1px sliver at rest and widens when the row is hovered; with the rail's resize handle over that last
    // column, a click aimed at the sliver lands on the handle. Hover the row first, which is what a reader does.
    await page.locator('button.hz-scope').first().hover();
    await page.getByRole('button', { name: `Actions for ${scope.label}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
    const input = page.getByRole('textbox', { name: `Name of ${scope.label}`, exact: true });
    await expect(input).toBeFocused();
    return input;
  };
  let input = await start();
  await input.fill('Discarded name');
  const cancel = page.getByRole('button', { name: 'Cancel renaming Rename workspace', exact: true });
  const confirm = page.getByRole('button', { name: 'Confirm renaming Rename workspace', exact: true });
  await expect(cancel).toBeVisible();
  await expect(confirm).toBeVisible();
  if (screenshotPath) await page.screenshot({ path: screenshotPath });
  await cancel.click();
  await expect(input).toHaveCount(0);
  await expect(header).toHaveText('Rename workspace');
  expect(saved).toEqual([]);
  input = await start();
  await input.fill('  Saved name  ');
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Sessions', exact: true }).click();
  await expect(input).toBeVisible();
  expect(saved).toEqual([]);
  await confirm.click();
  // The new name shows before the engine has it.
  await expect(header).toHaveText('Saved name');
  await expect.poll(() => saved).toEqual(['Saved name']);
  input = await start();
  await input.fill('Escape name');
  await input.press('Escape');
  await expect(input).toHaveCount(0);
  await expect(header).toHaveText('Saved name');
  expect(saved).toEqual(['Saved name']);
  input = await start();
  await input.fill('   ');
  await expect(page.getByRole('button', { name: 'Confirm renaming Saved name', exact: true })).toBeDisabled();
  await input.press('Enter');
  await expect(input).toBeVisible();
  expect(saved).toEqual(['Saved name']);
  await input.fill('Keyboard name');
  await input.press('Enter');
  await expect(header).toHaveText('Keyboard name');
  await expect.poll(() => saved).toEqual(['Saved name', 'Keyboard name']);
}

/** A header click toggles once, including while opening an inactive workspace; revisits reuse reads. */
export async function checkWorkspaceSwitching(page: Page): Promise<void> {
  const scopes: Scope[] = ['Cache A', 'Cache B'].map((label, index) => ({
    id: `cache-${index}`, label, kind: 'folder', path: `C:\\cache-${index}`, addedAt: new Date().toISOString(),
  }));
  const counts = new Map<string, number>();
  await page.addInitScript(() => {
    if (!localStorage.getItem('howlness.scope')) localStorage.setItem('howlness.scope', 'cache-0');
    if (!localStorage.getItem('howlness.rail.expanded')) localStorage.setItem('howlness.rail.expanded', JSON.stringify({ 'cache-0': true }));
  });
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    const state: AppState = await response.json();
    await route.fulfill({ json: { ...state, scopes, sessions: fakeWorkspaceMasters(scopes) } });
  });
  await routeFakeWorkspaceMasters(page);
  await page.route(/\/api\/(?:scopes\/cache-\d\/git|agents\?|skills\?|mcp(?:\?|-presets))/, async (route) => {
    const url = new URL(route.request().url());
    const key = url.pathname + url.search;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    const json = url.pathname.endsWith('/git') ? { repos: [] }
      : url.pathname === '/api/agents' ? { agents: [] }
      : url.pathname === '/api/skills' ? { skills: [] }
      : url.pathname === '/api/mcp-presets' ? { presets: [] } : { servers: [], errors: [] };
    await route.fulfill({ json });
  });
  await page.reload();
  const a = page.locator('button.hz-scope').filter({ hasText: 'Cache A' });
  const b = page.locator('button.hz-scope').filter({ hasText: 'Cache B' });
  await expect(a).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => counts.get('/api/scopes/cache-0/git')).toBe(1);
  await b.click();
  await expect(b).toHaveClass(/active/);
  await expect.poll(() => counts.get('/api/scopes/cache-1/git')).toBe(1);
  await expect(page.locator('.hz-scope-icon .ws-spinner')).toHaveCount(0);
  await a.click();
  await expect(a).toHaveClass(/active/);
  await expect(a).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.hz-scope-icon .ws-spinner')).toHaveCount(0);
  await a.press('Space');
  await expect(a).toHaveAttribute('aria-expanded', 'true');
  await expect(a).toHaveClass(/active/);
  await b.click();
  await expect(b).toHaveClass(/active/);
  await expect(b).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.hz-scope-icon .ws-spinner')).toHaveCount(0);
  await a.click();
  await expect(a).toHaveClass(/active/);
  await expect(a).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.hz-scope-icon .ws-spinner')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show sessions in Cache B' }).click();
  await expect(b).toHaveAttribute('aria-expanded', 'true');
  await expect(a).toHaveClass(/active/);
  await page.getByRole('button', { name: 'Hide sessions in Cache B' }).click();
  await expect(b).toHaveAttribute('aria-expanded', 'false');
  // Revisits reuse what was read: every endpoint the workspaces asked for was answered once, whatever order the
  // answers arrived in (a workspace's capability reads land after its git read, so a count taken mid-switch misses
  // them and would look like a re-read).
  expect([...counts].filter(([, count]) => count !== 1)).toEqual([]);

  // A reload does read everything again, so the counts above are checked before it.
  await page.reload();
  await expect(a).toHaveClass(/active/);
  await expect(a).toHaveAttribute('aria-expanded', 'false');
  await expect(b).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'New session in Cache B' }).click();
  await expect(b).toHaveClass(/active/);
  await expect(b).toHaveAttribute('aria-expanded', 'true');
  await a.click();
  await expect(a).toHaveAttribute('aria-expanded', 'true');
}

/** First visits can wait for the engine to create the Workspace Master. */
export async function checkPendingWorkspaceSwitch(page: Page): Promise<void> {
  const scopes: Scope[] = ['Open workspace', 'Pending workspace', 'Next workspace', 'Fallback workspace'].map((label, index) => ({
    id: `pending-${index}`, label, kind: 'folder', path: `C:\\pending-${index}`, addedAt: '2026-12-01T09:00:00.000Z',
  }));
  const [open, pending, next] = fakeWorkspaceMasters(scopes);
  let pendingCreated = false;
  await page.addInitScript(() => {
    localStorage.setItem('howlness.scope', 'pending-0');
    localStorage.setItem('howlness.rail.expanded', JSON.stringify({ 'pending-0': true, 'pending-1': true, 'pending-3': true }));
  });
  await page.route('**/api/state', async (route) => {
    // The page cancels a state poll when it navigates (the test reloads): there is no response left to read then, and
    // that is the poll's end, not a failure of the app or of this test.
    const response = await route.fetch().catch(() => null);
    const state = response ? await response.json().catch(() => null) as AppState | null : null;
    if (!state) {
      await route.abort().catch(() => undefined);
      return;
    }
    await route.fulfill({ json: { ...state, scopes, sessions: pendingCreated ? [open, next, pending] : [open, next] } }).catch(() => undefined);
  });
  await routeFakeWorkspaceMasters(page);
  await page.route(/\/api\/scopes\/pending-\d\/git$/, (route) => route.fulfill({ json: { repos: [] } }));
  let finish = () => {};
  let requests = 0;
  await page.route('**/api/scopes/pending-1/workspace-master', async (route) => {
    requests++;
    await new Promise<void>((resolve) => { finish = resolve; });
    pendingCreated = true;
    await route.fulfill({ json: { session: pending, created: true } });
  });
  let finishFailure = () => {};
  let fallbacks = 0;
  await page.route('**/api/scopes/pending-3/workspace-master', async (route) => {
    if (++fallbacks > 1) await new Promise<void>((resolve) => { finishFailure = resolve; });
    await route.fulfill({ status: 409, json: { error: 'Not available' } });
  });
  await page.goto('/');

  const pendingRow = page.getByRole('button', { name: 'Pending workspace', exact: true });
  const nextRow = page.getByRole('button', { name: 'Next workspace', exact: true });
  await pendingRow.click();
  await expect(pendingRow).toHaveAttribute('aria-expanded', 'false');
  // It is open at once, while the engine still makes the session it opens on.
  await expect(pendingRow).toHaveClass(/active/);
  await expect.poll(() => requests).toBe(1);
  await pendingRow.click();
  await expect(pendingRow).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Hide sessions in Pending workspace' }).click();
  await expect(pendingRow).toHaveAttribute('aria-expanded', 'false');
  finish();
  await expect(pendingRow).toHaveClass(/active/);
  await expect(pendingRow).toHaveAttribute('aria-expanded', 'false');
  expect(requests).toBe(1);

  const fallbackRow = page.getByRole('button', { name: 'Fallback workspace', exact: true });
  await fallbackRow.click();
  await expect(fallbackRow).toHaveClass(/active/);
  await expect(fallbackRow).toHaveAttribute('aria-expanded', 'false');
  await nextRow.click();
  await expect(nextRow).toHaveClass(/active/);
  await expect(nextRow).toHaveAttribute('aria-expanded', 'true');

  await fallbackRow.click();
  await expect(fallbackRow).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => fallbacks).toBe(2);
  await pendingRow.click();
  await expect(pendingRow).toHaveClass(/active/);
  await expect(pendingRow).toHaveAttribute('aria-expanded', 'true');
  const failed = page.waitForResponse((response) => response.url().endsWith('/scopes/pending-3/workspace-master'));
  finishFailure();
  expect((await failed).status()).toBe(409);
  await expect(page.locator('.hz-scope-icon .ws-spinner')).toHaveCount(0);
  await expect(pendingRow).toHaveClass(/active/);
  await expect(fallbackRow).toHaveAttribute('aria-expanded', 'true');
}

/** Shrinks the Workspaces rail to its minimum and shows the Copilot app import, so the header has to wrap. */
export async function narrowWorkspacesRail(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('howlness.layout.rail', '200'));
  await page.route('**/api/copilot/app', (route) => route.fulfill({ json: { installed: true } }));
}

export async function checkWorkspacesRailHead(page: Page): Promise<void> {
  const rail = page.locator('.hz-rail');
  // One quiet + for everything that can be added (a small menu; the Copilot app's import is in it when that app is
  // installed). It has to fit beside the title at the rail's minimum width.
  const menu = rail.getByRole('button', { name: 'Add a workspace or a session' });
  const collapse = rail.getByRole('button', { name: 'Collapse the repos and folders panel' });
  await expect(menu).toBeVisible();
  await menu.click();
  await expect(page.getByRole('menuitem', { name: /^Import from Copilot/ })).toBeVisible();
  const workspaceOption = page.getByRole('menuitem', { name: /^Workspace\b/ });
  const multiRepoOption = page.getByRole('menuitem', { name: /^Multi-repo workspace\b/ });
  await expect(workspaceOption).toBeVisible();
  await expect(multiRepoOption).toBeVisible();
  // The menu is lifted out of the rail, so the narrow rail does not clip it.
  const optionBox = (await multiRepoOption.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(optionBox.x).toBeGreaterThanOrEqual(0);
  expect(optionBox.x + optionBox.width).toBeLessThanOrEqual(viewport.width);
  await page.keyboard.press('Escape');
  await expect(workspaceOption).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await workspaceOption.click();
  await expect(workspaceOption).toHaveCount(0);
  await expect(page.getByRole('form', { name: 'Pick a repo or folder' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel: close without adding' }).click();
  await expect(collapse).toBeVisible();

  const railBox = (await rail.boundingBox())!;
  const collapseBox = (await collapse.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  expect(railBox.width).toBeLessThanOrEqual(210);
  expect(collapseBox.x).toBeGreaterThanOrEqual(railBox.x);
  expect(collapseBox.x + collapseBox.width).toBeLessThanOrEqual(railBox.x + railBox.width);
  // The menu trigger stays inside the rail too, even when the rail is at its minimum width.
  expect(menuBox.x).toBeGreaterThanOrEqual(railBox.x);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(railBox.x + railBox.width + 0.5);

  await collapse.click();
  await expect(collapse).toHaveCount(0);
}
