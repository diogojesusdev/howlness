import { expect, test, type Page } from '@playwright/test';

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;

/** The scope is idempotent, so every test can call this. */
async function ensureScope(): Promise<void> {
  const response = await fetch(`${ENGINE}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: workspace }),
  });
  expect(response.ok).toBe(true);
}

async function openHarness(page: Page): Promise<void> {
  await ensureScope();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repos & folders' })).toBeVisible();
  // The scope is selected automatically (fresh profile → first scope).
  await expect(page.getByRole('button', { name: '+ New', exact: true })).toBeVisible();
}

/** Start a new session from the UI and send its first message. */
async function startSession(page: Page, prompt: string): Promise<void> {
  await page.getByRole('button', { name: '+ New', exact: true }).click();
  const composer = page.getByRole('textbox', { name: 'Message' });
  await composer.fill(prompt);
  await page.getByRole('button', { name: 'Send' }).click();
}

async function waitForAssistant(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.locator('.hl-msg-copilot')).toContainText(text, { timeout: 30_000 });
}

test('streams an answer with markdown and a cost line', async ({ page }) => {
  await openHarness(page);
  await startSession(page, 'Summarise this project.');
  await waitForAssistant(page, 'the engine is wired correctly');
  await expect(page.locator('.hl-prose')).toContainText('const answer = 42');
  await expect(page.locator('.hl-metrics')).toContainText('$');
  // The user message is in the thread too.
  await expect(page.locator('.ws-bubble')).toContainText('Summarise this project');
});

test('asks a question and continues after the answer', async ({ page }) => {
  await openHarness(page);
  await startSession(page, '[ask] Which approach should I take?');
  const card = page.locator('.hl-ask');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText('Which approach');
  await page.getByRole('button', { name: /The focused change/ }).click();
  await expect(card).toContainText('Answer: The focused change');
  await waitForAssistant(page, 'mock provider');
});

test('gates a tool call behind an approval and runs it after allowing', async ({ page }) => {
  await openHarness(page);
  await startSession(page, '[tool] run something');
  const approval = page.locator('.hl-approval');
  await expect(approval).toBeVisible({ timeout: 30_000 });
  await expect(approval).toContainText('bash');
  await page.getByRole('button', { name: 'Allow for this session' }).click();
  await expect(page.locator('.hl-tool')).toContainText('hello from the mock provider');
  await waitForAssistant(page, 'tool call finished');
});

test('renders rich chat widgets and switches tabs', async ({ page }) => {
  await openHarness(page);
  await startSession(page, '[rich] show me everything');
  await expect(page.getByText('Release checklist')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.rich')).toHaveCount(5);
  await expect(page.locator('.rich')).toContainText('+1');
  await page.getByRole('tab', { name: 'After' }).click();
  await expect(page.locator('.rich-tablist')).toContainText('After');
  await expect(page.getByText('trims the input')).toBeVisible();
});

test('quotes a selected passage into the next message', async ({ page }) => {
  await openHarness(page);
  await startSession(page, 'Explain the quote handling.');
  await waitForAssistant(page, 'mock provider');

  await page.evaluate(() => {
    const paragraph = [...document.querySelectorAll('.hl-prose p')].find((node) => node.textContent?.includes('Summary'));
    if (!paragraph) throw new Error('no paragraph to quote');
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.querySelector('.ws-messages')!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.locator('.hl-quote-btn').click();
  await expect(page.locator('.hl-quote')).toContainText('Summary');

  await page.getByRole('textbox', { name: 'Message' }).fill('What does that mean?');
  await page.getByRole('button', { name: 'Send' }).click();
  const bubble = page.locator('.ws-bubble').last();
  await expect(bubble).toContainText('What does that mean?');
  await expect(bubble.locator('.hl-chip')).toContainText('Summary');
});

test('cancels a turn, edits the prompt back and deletes the cancelled message', async ({ page }) => {
  await openHarness(page);
  await startSession(page, '[slow] keep streaming until I stop you');
  const stop = page.getByRole('button', { name: 'Stop' });
  await expect(stop).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(800);
  await stop.click();

  const cancelled = page.locator('.ws-bubble-cancelled');
  await expect(cancelled).toBeVisible();
  await expect(cancelled).toContainText('[slow]');

  await page.getByRole('button', { name: 'Edit and resend' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(/\[slow\]/);

  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(cancelled).toHaveCount(0);
});
