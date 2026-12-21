import path from 'node:path';
import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { newSessionFromRail } from './rail-new';

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;

interface Summary { id: string; title: string; state: string; hasQuestions?: boolean; lastResult?: string | null; launchedBy?: string | null; messagedBy?: string | null }

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`${ENGINE}${url}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.ok, `${method} ${url}`).toBe(true);
  return response.json() as Promise<T>;
}

const sessions = async () => (await api<{ sessions: Summary[] }>('GET', '/api/state')).sessions;
const call = (tool: string, args: Record<string, unknown>) => `[call ${tool} ${JSON.stringify(args)}]`;

async function footerBack(page: Page, label: string) {
  const back = page.getByRole('button', { name: label, exact: true });
  await expect(back).toHaveCount(1);
  await expect(back).toBeVisible();
  await expect(back).toHaveText(label);
  await expect.poll(() => back.evaluate((button) => {
    const footer = button.closest('.hl-composer-wrap');
    const log = footer?.parentElement?.querySelector('[role="log"]');
    const prompt = footer?.querySelector('.ws-composer [data-prompt-editor]');
    if (!footer || !log) return null;
    const rect = button.getBoundingClientRect();
    return {
      belowLog: rect.top >= log.getBoundingClientRect().bottom,
      abovePrompt: !prompt || rect.bottom <= prompt.getBoundingClientRect().top,
      clickable: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('button') === button,
    };
  })).toEqual({ belowLog: true, abovePrompt: true, clickable: true });
  return back;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: TOKEN });
});

test('a Workspace Master shows the sessions it launched with their state, and opens one', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // A retry gets its own workspace folder and scope, so the Workspace Master and its launched sessions start fresh.
  const root = path.join(path.dirname(workspace), `workspace-master-spec-${testInfo.retry}`);
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'README.md'), '# e2e Workspace Master workspace\n');
  const scopeName = path.basename(root);
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: root });
  const { session: workspaceMaster } = await api<{ session: Summary }>('POST', `/api/scopes/${scope.id}/workspace-master`, {});
  const helper = await api<Summary>('POST', `/api/scopes/${scope.id}/sessions`, {
    prompt: call('message_session', { session_id: workspaceMaster.id, text: 'Ready to help.' }),
    title: 'Helper',
  });
  await expect.poll(async () => {
    const list = await sessions();
    const lead = list.find((item) => item.id === workspaceMaster.id);
    return lead?.messagedBy === helper.id && lead.state === 'idle'
      && list.find((item) => item.id === helper.id)?.state === 'idle';
  }, { timeout: 60_000 }).toBe(true);
  await api('POST', `/api/sessions/${workspaceMaster.id}/message`, {
    text: [
      call('message_session', { session_id: helper.id, text: '[ask] which approach' }),
      call('start_session', { prompt: 'Write the release notes', title: 'Release notes' }),
    ].join(' '),
  });
  // The started session finishes; the messaged one waits for the user's answer.
  await expect.poll(async () => {
    const list = await sessions();
    const notes = list.find((item) => item.launchedBy === workspaceMaster.id);
    const asking = list.find((item) => item.id === helper.id);
    return !!notes?.lastResult && notes.state === 'idle' && !!asking?.hasQuestions;
  }, { timeout: 90_000 }).toBe(true);

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const scopeButton = page.locator('.hz-scope', { hasText: scopeName }).first();
  await expect(scopeButton).toBeVisible({ timeout: 20_000 });
  await scopeButton.click();
  const showSessions = page.getByRole('button', { name: `Show sessions in ${scopeName}` });
  if (await showSessions.isVisible()) await showSessions.click();

  // The Workspace Master is a card of its own above the sessions, never one of them; the sessions it launched sit under it.
  const scopeNode = page.locator('.hz-scope-node', { has: page.getByRole('button', { name: `New in ${scopeName}: a session or an OpenSpec change`, exact: true }) });
  const workspaceMasterCard = scopeNode.getByRole('button', { name: `Open the Workspace Master of ${scopeName}` });
  await expect(workspaceMasterCard).toBeVisible({ timeout: 20_000 });
  await expect(scopeNode.locator('.hz-sess', { has: page.locator('.hz-sess-name', { hasText: /^Workspace Master$/ }) })).toHaveCount(0);
  // A lead cannot be archived or deleted: its rail ⋯ menu carries Clear… and opens the same Clear dialog as the chat.
  await workspaceMasterCard.hover();
  await scopeNode.getByRole('button', { name: 'Actions for Workspace Master', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Clear…' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Clear…' }).click();
  const clearLead = page.getByRole('dialog', { name: 'Clear this session' });
  await expect(clearLead).toContainText('the Workspace Master stays in the sidebar');
  await page.keyboard.press('Escape');
  await expect(clearLead).toHaveCount(0);
  const railLaunched = scopeNode.locator('.ws-launched.lead-workspace-master');
  await expect(railLaunched).toContainText('Release notes');
  // What it launched is shown there and not again in the flat list.
  await expect(scopeNode.locator('.hz-sess', { hasText: 'Release notes' })).toHaveCount(0);
  await workspaceMasterCard.click();
  // A lead is known by its role, not by a title: the header shows its badge and no session name.
  const badge = page.locator('.hl-lead-badge');
  await expect(badge).toContainText('workspace-master');
  await expect(page.locator('h2.hl-session-title')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Back to / })).toHaveCount(0);

  // What it started or messaged sits in a folded header strip (e25d2a6 dropped the waiting line above it).
  // The toggle sits on the role line beside the badge; its rows open in the strip under the header.
  await page.getByRole('button', { name: /^Launched by this Workspace Master/ }).click();
  const launched = page.getByRole('group', { name: 'Sessions launched by this Workspace Master' });
  const notesRow = launched.locator('.hl-launched-row', { hasText: 'Release notes' });
  await expect(notesRow).toContainText('Finished · “You said: “Write the release notes”', { timeout: 30_000 });
  await expect(launched.locator('.hl-launched-row', { hasText: 'Helper' })).toContainText('Waiting for your answer');
  await expect(launched.locator('.hl-launched-row.needs')).toHaveCount(1);

  // A click on the session card opens it with the same lead return as opening it from the rail, never the quiet
  // "Go back to" breadcrumb.
  await notesRow.click();
  await expect(page.locator('h2.hl-session-title')).toHaveText('Release notes');
  const back = await footerBack(page, 'Back to Workspace Master');
  await expect(page.getByRole('button', { name: /^Go back to / })).toHaveCount(0);
  await back.press('Enter');
  await expect(badge).toContainText('workspace-master');
  await expect(page.getByRole('group', { name: 'Workspace Master', exact: true })).toBeFocused();

  // A lead cannot be deleted or archived, only cleared: its menu button says so.
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /^Clear/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Delete/ })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: /^Archive/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();

  await railLaunched.getByRole('button', { name: 'Open Helper', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveCount(0);
  await footerBack(page, 'Back to Workspace Master');
});

test('a narrow chat can return to its Change Master without covering the conversation', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const root = path.join(path.dirname(workspace), `chat-navigation-spec-${testInfo.retry}`);
  fs.rmSync(root, { recursive: true, force: true });
  fs.cpSync(path.resolve('apps', 'engine', 'test', 'fixtures', 'openspec', 'tdd-store'), root, { recursive: true });
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: root });
  const { session: master } = await api<{ session: Summary }>('POST', `/api/scopes/${scope.id}/openspec/changes/harden-auth/change-master`, {});
  await api('POST', `/api/sessions/${master.id}/message`, {
    text: call('start_session', { title: 'Verify the new sign-in journey', prompt: `[links] ${master.id}`, worktree: false }),
  });
  const child = () => sessions().then((list) => list.find((item) => item.launchedBy === master.id));
  await expect.poll(async () => (await child())?.state).toBe('idle');
  const opened = (await child())!;
  await page.addInitScript(({ scopeId, sessionId }) => {
    localStorage.setItem('howlness.scope', scopeId);
    localStorage.setItem(`howlness.session.${scopeId}`, sessionId);
  }, { scopeId: scope.id, sessionId: opened.id });

  await page.setViewportSize({ width: 1050, height: 780 });
  await page.goto('/');
  const log = page.getByRole('log', { name: 'Conversation' });
  const related = log.getByRole('group', { name: 'Related sessions', exact: true });
  await expect(related).toBeInViewport({ ratio: 1 });
  const back = await footerBack(page, 'Back to Change Master');
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const height = () => prompt.evaluate((editor) => editor.getBoundingClientRect().height);
  const emptyHeight = await height();
  await prompt.fill('Check the sign-in form.');
  await prompt.press('Shift+Enter');
  await prompt.pressSequentially('Record any errors.');
  expect(await height()).toBeGreaterThan(emptyHeight + 15);
  await prompt.fill('');
  await expect.poll(height).toBe(emptyHeight);

  await prompt.fill('[slow] Check the sign-in form.');
  await prompt.press('Enter');
  const liveStrip = page.locator('.hl-strip');
  await expect(liveStrip.getByText(/…$/)).toBeVisible();
  expect(await liveStrip.evaluate((strip) => strip.getBoundingClientRect().bottom
    <= strip.parentElement!.querySelector('.hl-return-row')!.getBoundingClientRect().top)).toBe(true);
  await expect(page.getByRole('button', { name: 'Queue', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(liveStrip).toHaveCount(0);

  await prompt.press('Shift+Tab');
  await expect(back).toBeFocused();
  await back.press('Space');
  await expect(page.getByRole('group', { name: 'Change Master: harden-auth', exact: true })).toBeFocused();
  await expect(back).toHaveCount(0);

  await newSessionFromRail(page, page.getByRole('button', { name: `New in ${path.basename(root)}: a session or an OpenSpec change`, exact: true }));
  await expect(page.getByRole('heading', { name: /^New session ·/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Back to / })).toHaveCount(0);
});
