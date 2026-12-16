import path from 'node:path';
import { expect, test } from '@playwright/test';

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const scopeName = path.basename(workspace);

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

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: TOKEN });
});

test('an orchestrator shows the sessions it launched with their state, and opens one', async ({ page }) => {
  test.setTimeout(180_000);
  const scope = await api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: workspace });
  const { session: orchestrator } = await api<{ session: Summary }>('POST', `/api/scopes/${scope.id}/orchestrator`, {});
  const helper = await api<Summary>('POST', `/api/scopes/${scope.id}/sessions`, {
    prompt: call('message_session', { session_id: orchestrator.id, text: 'Ready to help.' }),
    title: 'Helper',
  });
  await expect.poll(async () => {
    const list = await sessions();
    const lead = list.find((item) => item.id === orchestrator.id);
    return lead?.messagedBy === helper.id && lead.state === 'idle'
      && list.find((item) => item.id === helper.id)?.state === 'idle';
  }, { timeout: 60_000 }).toBe(true);
  await api('POST', `/api/sessions/${orchestrator.id}/message`, {
    text: [
      call('message_session', { session_id: helper.id, text: '[ask] which approach' }),
      call('start_session', { prompt: 'Write the release notes', title: 'Release notes' }),
    ].join(' '),
  });
  // The started session finishes; the messaged one waits for the user's answer.
  await expect.poll(async () => {
    const list = await sessions();
    const notes = list.find((item) => item.launchedBy === orchestrator.id);
    const asking = list.find((item) => item.id === helper.id);
    return !!notes?.lastResult && notes.state === 'idle' && !!asking?.hasQuestions;
  }, { timeout: 90_000 }).toBe(true);

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const scopeButton = page.locator('.hz-scope', { hasText: scopeName }).first();
  await expect(scopeButton).toBeVisible({ timeout: 20_000 });
  await scopeButton.click();
  const showSessions = page.getByRole('button', { name: `Show sessions in ${scopeName}` });
  if (await showSessions.isVisible()) await showSessions.click();

  // The orchestrator is a card of its own above the sessions, never one of them; the sessions it launched sit under it.
  const scopeNode = page.locator('.hz-scope-node', { has: page.getByRole('button', { name: `New session in ${scopeName}`, exact: true }) });
  const orchestratorCard = scopeNode.getByRole('button', { name: `Open the orchestrator of ${scopeName}` });
  await expect(orchestratorCard).toBeVisible({ timeout: 20_000 });
  await expect(scopeNode.locator('.hz-sess', { has: page.locator('.hz-sess-name', { hasText: /^Orchestrator$/ }) })).toHaveCount(0);
  const railLaunched = scopeNode.locator('.ws-launched.lead-orchestrator');
  await expect(railLaunched).toContainText('Release notes');
  // What it launched is shown there and not again in the flat list.
  await expect(scopeNode.locator('.hz-sess', { hasText: 'Release notes' })).toHaveCount(0);
  await orchestratorCard.click();
  // A lead is known by its role, not by a title: the header shows its badge and no session name.
  const badge = page.locator('.hl-lead-badge');
  await expect(badge).toContainText('orchestrator');
  await expect(page.locator('h2.hl-session-title')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Back to / })).toHaveCount(0);

  // What it started or messaged sits in a folded header strip (e25d2a6 dropped the waiting line above it).
  // The toggle sits on the role line beside the badge; its rows open in the strip under the header.
  await page.getByRole('button', { name: /^Launched by this orchestrator/ }).click();
  const launched = page.getByRole('group', { name: 'Sessions launched by this orchestrator' });
  const notesRow = launched.locator('.hl-launched-row', { hasText: 'Release notes' });
  await expect(notesRow).toContainText('Finished · “You said: “Write the release notes”', { timeout: 30_000 });
  await expect(launched.locator('.hl-launched-row', { hasText: 'Helper' })).toContainText('Waiting for your answer');
  await expect(launched.locator('.hl-launched-row.needs')).toHaveCount(1);

  // A click opens the session; Back returns to the orchestrator.
  await notesRow.click();
  await expect(page.locator('h2.hl-session-title')).toHaveText('Release notes');
  await page.getByRole('button', { name: /Back to orchestrator/ }).click();
  await expect(badge).toContainText('orchestrator');

  // A lead cannot be deleted or archived, only cleared: its menu button says so.
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: /^Clear/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Delete/ })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: /^Archive/ })).toHaveCount(0);
});
