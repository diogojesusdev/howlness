import path from 'node:path';
import { expect, test } from '@playwright/test';

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const scopeName = path.basename(workspace);

interface Summary { id: string; title: string; state: string; hasQuestions?: boolean; lastResult?: string | null; launchedBy?: string | null }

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
  // An idle session the orchestrator will message, and a coordinator that messages it and starts another one.
  const helper = await api<Summary>('POST', `/api/scopes/${scope.id}/sessions`, { prompt: 'Look around', title: 'Helper' });
  await expect.poll(async () => (await sessions()).find((item) => item.id === helper.id)?.lastResult ?? null, { timeout: 60_000 }).toBeTruthy();
  const orchestrator = await api<Summary>('POST', `/api/scopes/${scope.id}/sessions`, {
    kind: 'orchestrator',
    title: 'Coordinator',
    prompt: [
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

  // The rail nests the started session under its orchestrator, which shows what it waits for.
  const orchestratorRow = page.locator('.hz-sess', { has: page.locator('.hz-sess-name', { hasText: /^Coordinator$/ }) }).first();
  await expect(orchestratorRow).toBeVisible({ timeout: 20_000 });
  await expect(orchestratorRow.locator('.hz-orch-badge')).toHaveText('1');
  await expect(page.locator('.hz-sess.hz-sess-nested', { hasText: 'Release notes' })).toBeVisible();
  await orchestratorRow.locator('.hz-sess-open').click();
  await expect(page.locator('h2.hl-session-title')).toHaveText('Coordinator');

  const launched = page.getByRole('group', { name: 'Sessions launched by the orchestrator' });
  await expect(launched.getByRole('status')).toContainText('Orchestrating… waiting for Helper (needs you)', { timeout: 30_000 });
  const notesRow = launched.locator('.hl-launched-row', { hasText: 'Release notes' });
  await expect(notesRow).toContainText('Finished · “You said: “Write the release notes”');
  await expect(launched.locator('.hl-launched-row', { hasText: 'Helper' })).toContainText('Waiting for your answer');
  await expect(launched.locator('.hl-launched-row.needs')).toHaveCount(1);

  // A click opens the session; Back returns to the orchestrator.
  await notesRow.click();
  await expect(page.locator('h2.hl-session-title')).toHaveText('Release notes');
  await page.getByRole('button', { name: 'Back to orchestrator', exact: true }).click();
  await expect(page.locator('h2.hl-session-title')).toHaveText('Coordinator');
});
