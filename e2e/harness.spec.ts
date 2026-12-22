import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page, type WebSocketRoute } from '@playwright/test';
import { newSessionFromRail } from './rail-new';

/**
 * Harness parity with the legacy tool (OPENSPEC-PLAN.md 5.7 and 5.8): images
 * returned by tools, next-step and session-link buttons, the metrics line, and
 * the review comments of a checkout's pull request in Source control. The
 * engine runs the mock model and the fake gh CLI, so nothing reaches GitHub.
 */
const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const scopeName = path.basename(workspace);
const PICTURE_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAYCAIAAAAH5iiXAAAAWUlEQVR4nGO8ucSRYSAA04DYyjBqMR0BEz0tG9kWMyrISA6IxUwDYivDSLSYBZmTVedEqv5pTfsgjPoFm4hR35jgN1KDmmnUYnoBJrrZxDDSLWYcrSQY6AQAT+8ImFiVyKQAAAAASUVORK5CYII=';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: TOKEN });
});

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`${ENGINE}${url}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url} → ${response.status}: ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

async function openScope(page: Page, folder: string): Promise<void> {
  await api('POST', '/api/scopes', { kind: 'folder', path: folder });
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const row = page.locator('.hz-scope', { hasText: path.basename(folder) }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
  // The row opens its workspace a moment later, and the one before stays on screen until then.
  await expect(page.locator('h2.hz-name')).toHaveText(path.basename(folder));
}

async function startSession(page: Page, prompt: string): Promise<void> {
  await newSessionFromRail(page, page.locator('.hz-scope-row', { hasText: scopeName }).first().locator('.hz-scope-new'));
  await page.getByRole('textbox', { name: 'Message' }).fill(prompt);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

/** Fires the dragstart Chrome fires, then a dragover at the top or bottom edge of the target row. */
async function dragOver(source: Locator, target: Locator, side: 'before' | 'after'): Promise<void> {
  await source.evaluate((element) => {
    element.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true }));
  });
  await target.evaluate((element, where) => {
    const bounds = element.getBoundingClientRect();
    const clientY = where === 'before' ? bounds.top + 2 : bounds.bottom - 2;
    element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: bounds.left + 10, clientY }));
  }, side);
}

/** Drops on the row at the same edge the dragover used. */
async function dropOn(target: Locator, side: 'before' | 'after'): Promise<void> {
  await target.evaluate((element, where) => {
    const bounds = element.getBoundingClientRect();
    const clientY = where === 'before' ? bounds.top + 2 : bounds.bottom - 2;
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: bounds.left + 10, clientY }));
    element.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true }));
  }, side);
}

async function waitForAssistant(page: Page, text: string | RegExp): Promise<void> {
  const last = page.locator('.hl-msg-copilot').last();
  await expect(last).toContainText(text, { timeout: 45_000 });
  // The reply reads complete before the turn ends: wait for the composer's Stop button to go.
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 45_000 });
}

/** Turns on the chat's one verbose switch (469630b replaced the density button), so every step row is drawn. */
async function verbose(page: Page): Promise<void> {
  const toggle = page.getByRole('switch', { name: /^verbose/i });
  if (await toggle.getAttribute('aria-checked') !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
}

test('shows an image a tool returned in its card, full screen on click', async ({ page }) => {
  fs.writeFileSync(path.join(workspace, 'pixel.png'), Buffer.from(PICTURE_BASE64, 'base64'));
  await openScope(page, workspace);
  await startSession(page, '[image] pixel.png');
  await waitForAssistant(page, 'tool call finished');
  await verbose(page);
  // A finished turn's steps fold to one line (d706bc5): open them.
  const head = page.locator('.hl-process-head').first();
  if (await head.getAttribute('aria-expanded') === 'false') await head.click();

  const card = page.locator('.hl-tool', { hasText: 'pixel.png' });
  const thumb = card.getByRole('button', { name: /^View .+\.png full screen$/ });
  await expect(thumb).toBeVisible();
  await expect(thumb.locator('img')).toHaveJSProperty('naturalWidth', 40);
  await thumb.click();
  const overlay = page.locator('.img-overlay');
  await expect(overlay).toBeVisible();
  await expect(overlay.locator('img')).toHaveJSProperty('naturalWidth', 40);
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
});

test('next-step buttons are picked, then run in this session', async ({ page }) => {
  await openScope(page, workspace);
  await startSession(page, '[next] what now?');
  const steps = page.locator('.hl-next');
  await expect(steps).toBeVisible({ timeout: 30_000 });
  await waitForAssistant(page, 'tool call finished');
  // A regular session is not offered a "new session" step: it does the work itself.
  await expect(steps.getByRole('button', { name: 'Review in a new session' })).toHaveCount(0);

  await steps.getByRole('button', { name: 'Run the tests' }).click();
  await steps.getByRole('button', { name: /Run selected \(1\)/ }).click();
  await expect(page.locator('.ws-bubble').last()).toContainText('Run the tests and report the failures');
  await waitForAssistant(page, 'Run the tests and report the failures');
});

test('a missed next-step check recovers without a new prompt or a duplicate answer', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openScope(page, workspace);
  await startSession(page, '[skip-next-step-check] Report the result');
  await waitForAssistant(page, 'Report the result');
  await expect(page.locator('.hl-msg-copilot')).toHaveCount(1);
  await expect(page.locator('.ws-bubble')).toHaveCount(1);
  await expect(page.locator('.hl-next').getByRole('button', { name: 'Verify the result' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a session link opens the linked session, and the metrics line counts tokens, cost and context', async ({ page }) => {
  const scope = (await api<{ scopes: Array<{ id: string; path: string }> }>('GET', '/api/state')).scopes
    .find((item) => path.resolve(item.path) === path.resolve(workspace))
    ?? await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: workspace });
  const target = await api<{ id: string }>('POST', `/api/scopes/${scope.id}/sessions`, { prompt: 'The linked one.', title: 'Linked target' });
  await openScope(page, workspace);
  await startSession(page, `[links] ${target.id}`);
  await verbose(page);

  // The reply's related sessions are one card per session (RelatedSessions), not the old .hl-links row. A turn that is
  // still running draws its own group ("Related sessions · this turn so far"), so name the finished one exactly.
  const links = page.getByRole('group', { name: 'Related sessions', exact: true });
  await expect(links).toBeVisible({ timeout: 30_000 });
  await waitForAssistant(page, 'tool call finished');

  const metrics = page.locator('.hl-meta');
  // The window is the model's: 128k for mock-coder, 200k for mock-alt, which chat.spec's model-switch tests may leave picked.
  await expect(metrics).toContainText(/\d+%.*\d[\d.,k]*\/(128|200)k/);
  await page.getByRole('button', { name: 'Token and session details' }).click();
  const facts = page.locator('.hl-metrics-facts');
  await expect(facts).toContainText(/In\s*\d[\d.,k]*\s*Out\s*\d[\d.,k]*/);
  await expect(facts).not.toContainText('$');
  await page.keyboard.press('Escape');
  await expect(page.locator('.hl-cost')).toContainText('$');

  await links.getByRole('button', { name: /^Linked target/ }).click();
  await expect(page.locator('.hl-session-title')).toHaveText('Linked target');
  await expect(page.locator('.ws-bubble').first()).toContainText('The linked one.');
});

test('Source control lists the review comments of the pull request and triages them in a read-only session', async ({ page }) => {
  // A folder whose origin is a GitHub repository, on a feature branch: the fake gh has pull request #5 for it.
  const repo = path.join(path.dirname(workspace), `widgets-${Date.now() % 100000}`);
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.ts'), 'const b = 3;\n');
  git('add', '-A');
  git('-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', 'initial');
  git('remote', 'add', 'origin', 'https://h.example/acme/widgets.git');
  git('checkout', '-q', '-b', 'feature/widgets');

  await openScope(page, repo);
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Source control' }).click();
  await expect(page.locator('.scm-col')).toContainText('PR #5', { timeout: 30_000 });
  await expect(page.locator('.hl-git-next')).toContainText('Next: Publish the branch');
  await page.getByRole('navigation', { name: 'Repo views' }).getByRole('button', { name: /Review comments/ }).click();

  // The AI block below the list is named "AI assistance for review comments" too, so name this one exactly.
  const comments = page.getByRole('region', { name: 'Review comments', exact: true });
  await expect(comments).toContainText('2 open · 0 handled · 1 resolved', { timeout: 30_000 });
  // Open first: the reviewer's thread and the general comment; the resolved thread is folded away.
  await expect(comments.locator('[data-comment="2"]')).toContainText('Please rename b to something clearer');
  await expect(comments.locator('[data-comment="3"]')).toContainText('Could you add a test for the widget?');
  await expect(comments.locator('[data-comment="1"]')).toHaveCount(0);
  await comments.getByRole('button', { name: '1 resolved' }).click();
  await expect(comments.locator('[data-comment="1"]')).toContainText('resolved');

  // Reply and resolve go to the fake gh.
  const open = comments.locator('[data-comment="2"]');
  await open.getByRole('button', { name: 'Reply' }).click();
  await open.getByRole('textbox', { name: 'Reply to comment #2' }).fill('Renamed it.');
  await open.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.locator('.hl-toast').filter({ hasText: 'Replied to #2' }).first()).toBeVisible();
  await open.getByRole('button', { name: 'Resolve' }).click();
  await expect(page.locator('.hl-toast').filter({ hasText: 'Resolved #2' }).first()).toBeVisible();
  await expect(comments.getByRole('button', { name: 'Refresh the review comments' })).toBeEnabled();

  // Triage only the general comment: a read-only session with the pr-comment-triage skill opens.
  await comments.getByRole('checkbox', { name: 'Pick comment #3' }).check();
  await expect(comments).toContainText('1 selected comment');

  // "Prepare AI fix prompt" puts the hand-off in a composer (a new session here: the folder has no owning session).
  await comments.getByRole('button', { name: 'Prepare AI fix prompt' }).click();
  const composer = page.getByRole('textbox', { name: 'Message' });
  await expect(composer).toHaveText(/^Address this review comment on pull request #5 \(Widgets\) of acme\/widgets, branch `feature\/widgets`/);
  await expect(composer).toHaveText(/Could you add a test for the widget\?/);
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Source control' }).click();
  await page.getByRole('navigation', { name: 'Repo views' }).getByRole('button', { name: /Review comments/ }).click();
  await expect(comments).toContainText('2 open', { timeout: 30_000 });
  await comments.getByRole('checkbox', { name: 'Pick comment #3' }).check();
  await expect(comments).toContainText('1 selected comment');

  await comments.getByRole('button', { name: 'Analyze with AI' }).click();
  await expect(page.locator('.hl-session-title')).toHaveText('Triage PR #5 comments', { timeout: 30_000 });
  const first = page.locator('.ws-bubble').first();
  await expect(first).toContainText('pr-comment-triage skill');
  await expect(first).toContainText('#3 · general comment · lead · 12');
  await expect(first).not.toContainText('#2 ·');
});

test('Source control keeps its content on screen while it polls and while the state refreshes', async ({ page }) => {
  const repo = path.join(path.dirname(workspace), `gadgets-${Date.now() % 100000}`);
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.ts'), 'const b = 3;\n');
  git('add', '-A');
  git('-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', 'initial');
  git('checkout', '-q', '-b', 'feature/gadgets');

  const engineSockets: WebSocketRoute[] = [];
  await page.routeWebSocket(new RegExp(`:${process.env.E2E_ENGINE_PORT}/`), (socket) => {
    socket.connectToServer();
    engineSockets.push(socket);
  });
  await openScope(page, repo);
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Source control' }).click();
  const chip = page.locator('.scm-col .hl-chips').first();
  await expect(chip).toContainText('feature/gadgets', { timeout: 30_000 });

  // From now on, count the times the loading line shows or the chips are rebuilt.
  await chip.evaluate((element) => {
    const win = window as unknown as { __flashes: number; __chips: Element };
    win.__flashes = 0;
    win.__chips = element;
    new MutationObserver(() => {
      if (document.body.textContent?.includes('Reading the repos')) win.__flashes += 1;
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });

  // A state reload (what a reconnect does) replaces the scope object; the git poll runs every 10 s.
  engineSockets.forEach((socket) => void socket.close());
  await page.waitForTimeout(12_000);

  expect(await page.evaluate(() => (window as unknown as { __flashes: number }).__flashes)).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __chips: Element }).__chips.isConnected)).toBe(true);
  await expect(chip).toContainText('feature/gadgets');
});

test('dragging a repo or folder shows where it lands and drops it there', async ({ page }) => {
  const archive = path.join(path.dirname(workspace), `archive-${Date.now() % 100_000}`);
  const archiveName = path.basename(archive);
  fs.mkdirSync(archive, { recursive: true });
  await api('POST', '/api/scopes', { kind: 'folder', path: workspace });
  await api('POST', '/api/scopes', { kind: 'folder', path: archive });
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });

  const names = () => page.locator('.hz-scope-row .hz-scope-name').allTextContents();
  const row = (name: string) => page.locator('.hz-scope-row', { hasText: name }).first();
  await expect(row(archiveName)).toBeVisible({ timeout: 20_000 });

  // The half of the row under the pointer decides the side the line is drawn on.
  await dragOver(row(scopeName), row(archiveName), 'before');
  await expect(row(archiveName)).toHaveClass(/drop-before/);
  await dragOver(row(scopeName), row(archiveName), 'after');
  await expect(row(archiveName)).toHaveClass(/drop-after/);

  // Dropped on the lower half of the other scope, it lands right after it.
  await dropOn(row(archiveName), 'after');
  await expect(page.locator('.hz-scope-row.drop-after')).toHaveCount(0);
  await expect.poll(async () => {
    const after = await names();
    return after.includes(scopeName) && after.includes(archiveName) && after.indexOf(scopeName) === after.indexOf(archiveName) + 1;
  }).toBe(true);

  // Dropped on the upper half, right before it.
  await dragOver(row(scopeName), row(archiveName), 'before');
  await dropOn(row(archiveName), 'before');
  await expect(page.locator('.hz-scope-row.drop-before')).toHaveCount(0);
  await expect.poll(async () => {
    const order = await names();
    return order.includes(scopeName) && order.includes(archiveName) && order.indexOf(scopeName) === order.indexOf(archiveName) - 1;
  }).toBe(true);
  const before = await names();

  // A drop on the row itself is a no-op, not a jump.
  await dragOver(row(scopeName), row(scopeName), 'before');
  await expect(page.locator('.hz-scope-row.drop-before, .hz-scope-row.drop-after')).toHaveCount(0);
  expect(await names()).toEqual(before);
});

test('dragging a session shows where it lands, and a session that runs does not move', async ({ page }) => {
  const folder = path.join(path.dirname(workspace), `order-${Date.now() % 100_000}`);
  fs.mkdirSync(folder, { recursive: true });
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: folder });
  const made: Array<{ id: string }> = [];
  // Created one at a time, so each is newer than the one before it; the newest shows on top.
  for (const title of ['Order first session', 'Order second session', 'Order third session']) {
    made.push(await api<{ id: string }>('POST', `/api/scopes/${scope.id}/sessions`, { prompt: title, title }));
  }

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const scopeRow = page.locator('.hz-scope-row', { hasText: path.basename(folder) }).first();
  await expect(scopeRow).toBeVisible({ timeout: 20_000 });
  const caret = scopeRow.getByRole('button', { name: /sessions in/ });
  if ((await caret.getAttribute('aria-expanded')) !== 'true') await caret.click();

  const order = () => page.locator('.hz-sess .hz-sess-name').allTextContents();
  const position = async (title: string) => (await order()).findIndex((name) => name.includes(title));
  const row = (title: string) => page.locator('.hz-sess', { has: page.locator('.hz-sess-name', { hasText: title }) }).first();
  await expect(row('Order first session')).toBeVisible({ timeout: 30_000 });
  await expect(row('Order third session')).toBeVisible({ timeout: 30_000 });
  // Newest on top, oldest at the bottom.
  expect(await position('Order third session')).toBeLessThan(await position('Order first session'));

  // The half of the row under the pointer decides the side the line is drawn on.
  await dragOver(row('Order third session'), row('Order first session'), 'before');
  await expect(row('Order first session')).toHaveClass(/drop-before/);
  await dragOver(row('Order third session'), row('Order first session'), 'after');
  await expect(row('Order first session')).toHaveClass(/drop-after/);

  // Dropped on the lower half of the oldest session, the newest lands right after it.
  await dropOn(row('Order first session'), 'after');
  await expect(page.locator('.hz-sess.drop-before, .hz-sess.drop-after')).toHaveCount(0);
  await expect.poll(async () => (await position('Order third session')) === (await position('Order first session')) + 1).toBe(true);
  const dropped = await order();

  // A turn moves the session's updatedAt, never its row.
  await api('POST', `/api/sessions/${made[2]!.id}/message`, { text: 'One more turn' });
  await page.waitForTimeout(3000);
  expect(await order()).toEqual(dropped);

  // A reload comes back the way the list was left.
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
  await expect(row('Order first session')).toBeVisible({ timeout: 30_000 });
  expect(await order()).toEqual(dropped);

  // Dropped on the row itself is a no-op: it stays where it is.
  await dragOver(row('Order third session'), row('Order third session'), 'before');
  await expect(page.locator('.hz-sess.drop-before, .hz-sess.drop-after')).toHaveCount(0);
  expect(await order()).toEqual(dropped);
});
