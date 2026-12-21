import path from 'node:path';
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import type { ChatPayload, SessionPlan, TimelineItem } from '@howlness/protocol';
import { expandWorkspaceTabs } from './tabs';
import { newSessionFromRail } from './rail-new';

const ENGINE = `http://127.0.0.1:${process.env.E2E_ENGINE_PORT ?? '8796'}`;
const TOKEN = 'e2e-token';
const workspace = process.env.E2E_WORKSPACE!;
const scopeName = path.basename(workspace);

/** The + on the workspace's row in the scope tree: a new session in that repo/folder. */
function newSessionButton(page: Page) {
  return page.locator('.hz-scope-row', { hasText: scopeName }).first().locator('.hz-scope-new');
}

test.beforeEach(async ({ page }) => {
  await expandWorkspaceTabs(page);
  // Point the SPA at the engine this run started, regardless of Vite env.
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: TOKEN });
});

/** The scope is idempotent, so every test can call this. */
async function ensureScope(): Promise<{ id: string }> {
  const response = await fetch(`${ENGINE}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: workspace }),
  });
  expect(response.ok).toBe(true);
  return response.json() as Promise<{ id: string }>;
}

/** The Markdown the engine stored for the test scope: the WYSIWYG editor saves Markdown. */
async function notesMarkdown(): Promise<string> {
  const auth = { authorization: `Bearer ${TOKEN}` };
  const state = await (await fetch(`${ENGINE}/api/state`, { headers: auth })).json() as {
    scopes: Array<{ id: string; path: string }>;
  };
  const scope = state.scopes.find((item) => item.path.toLowerCase() === workspace.toLowerCase());
  if (!scope) throw new Error('the test scope is not registered');
  const notes = await (await fetch(`${ENGINE}/api/scopes/${scope.id}/notes`, { headers: auth })).json() as { content: string };
  return notes.content;
}

async function openScope(page: Page): Promise<void> {
  await ensureScope();
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Workspaces' })).toBeVisible();
  const scope = page.locator('.hz-scope', { hasText: scopeName }).first();
  await expect(scope).toBeVisible({ timeout: 20_000 });
  await scope.click();
  await expect(newSessionButton(page)).toBeVisible({ timeout: 20_000 });
  await showSessions(page);
}

/** Unfolds the workspace's session list in the rail. A click on a workspace row flips its list, so after a reload
 *  (which keeps the selection and what was open) the click in openScope can leave it folded. */
async function showSessions(page: Page): Promise<void> {
  const show = page.getByRole('button', { name: `Show sessions in ${scopeName}` });
  if (await show.count()) await show.first().click();
  await expect(page.getByRole('button', { name: `Hide sessions in ${scopeName}` }).first()).toBeVisible();
}

/** Start a new session from the UI and send its first message. */
async function startSession(page: Page, prompt: string): Promise<void> {
  await newSessionButton(page).click();
  const composer = page.getByRole('textbox', { name: 'Message' });
  await composer.fill(prompt);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}

async function waitForAssistant(page: Page, text: string | RegExp): Promise<void> {
  const last = page.locator('.hl-msg-copilot').last();
  await expect(last).toContainText(text, { timeout: 45_000 });
  // The streamed reply reads complete before the turn has ended and its final item has landed (with a later stamp):
  // wait for the turn to end, which takes the composer's Stop button away.
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 45_000 });
}

/** A 40x24 PNG: the engine normalises prompt images, so the bytes must decode, and a
 *  thumbnail with something in it is also a target the overlay can be clicked on. */
const PICTURE_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAYCAIAAAAH5iiXAAAAWUlEQVR4nGO8ucSRYSAA04DYyjBqMR0BEz0tG9kWMyrISA6IxUwDYivDSLSYBZmTVedEqv5pTfsgjPoFm4hR35jgN1KDmmnUYnoBJrrZxDDSLWYcrSQY6AQAT+8ImFiVyKQAAAAASUVORK5CYII=';

interface DroppedFile {
  name: string;
  type: string;
  base64: string;
}

/** Builds a real DataTransfer in the page and fires the drag events Chrome fires. */
async function dropFiles(page: Page, selector: string, files: DroppedFile[]): Promise<void> {
  await page.locator(selector).evaluate((element, list) => {
    const data = new DataTransfer();
    for (const file of list) {
      const bytes = Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0));
      data.items.add(new File([bytes], file.name, { type: file.type }));
    }
    element.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  }, files);
}

/** Fires what Ctrl+V on an image produces: a paste whose clipboardData carries the file. */
async function pasteFiles(page: Page, selector: string, files: DroppedFile[]): Promise<void> {
  await page.locator(selector).evaluate((element, list) => {
    const data = new DataTransfer();
    for (const file of list) {
      const bytes = Uint8Array.from(atob(file.base64), (char) => char.charCodeAt(0));
      data.items.add(new File([bytes], file.name, { type: file.type }));
    }
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  }, files);
}

test('composer keeps the buttons on the picker line, with the meta beside the editor at the top edge', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await openScope(page);
  await newSessionButton(page).click();

  const composer = page.getByRole('group', { name: 'Message composer' });
  // The meta (verbose + context) starts on the editor's top line, only the composer's padding above it; under it the
  // pickers start on the left and the attach and send buttons end the same line.
  await expect(page.locator('.hl-pickers-line')).toHaveCount(0);
  await expect(composer.locator('.hl-composer-pickers .hl-pickers')).toHaveCount(1);
  const composerBox = await composer.boundingBox();
  const attachBox = await composer.getByRole('button', { name: 'Attach images or documents' }).boundingBox();
  const sendBox = await composer.getByRole('button', { name: 'Send', exact: true }).boundingBox();
  const pickersBox = await composer.locator('.hl-composer-pickers').boundingBox();
  const metaBox = await composer.locator('.hl-meta').boundingBox();
  const editorBox = await composer.locator('.hl-composer-editor').boundingBox();
  expect(composerBox && attachBox && sendBox && pickersBox && metaBox && editorBox).toBeTruthy();
  expect(editorBox!.x + editorBox!.width).toBeLessThanOrEqual(metaBox!.x + 1);
  expect(Math.abs(metaBox!.y - editorBox!.y)).toBeLessThanOrEqual(2);
  expect(metaBox!.y - composerBox!.y).toBeLessThanOrEqual(16);
  expect(pickersBox!.y).toBeGreaterThanOrEqual(editorBox!.y + editorBox!.height - 1);
  expect(Math.abs((sendBox!.y + sendBox!.height) - (pickersBox!.y + pickersBox!.height))).toBeLessThanOrEqual(2);
  expect(Math.abs((attachBox!.y + attachBox!.height) - (sendBox!.y + sendBox!.height))).toBeLessThanOrEqual(1);
  expect(Math.abs((attachBox!.y + attachBox!.height / 2) - (sendBox!.y + sendBox!.height / 2))).toBeLessThanOrEqual(8);
  expect(metaBox!.y + metaBox!.height).toBeLessThanOrEqual(sendBox!.y + 1);

  const model = page.getByRole('button', { name: /^model\s/i });
  await expect(model.locator('.hl-picker-value')).toBeVisible();
  // Two lines per picker: the label stays visible above the value.
  await expect(model.locator('.hl-picker-label')).toBeVisible();

  await model.click();
  await expect(page.getByPlaceholder('Search models')).toBeVisible();
  await model.click();
  await page.getByRole('button', { name: /^skills\s/i }).click();
  const menuBounds = await page.locator('.hl-picker-pop').boundingBox();
  expect(menuBounds).not.toBeNull();
  expect(menuBounds!.x).toBeGreaterThanOrEqual(0);
  expect(menuBounds!.x + menuBounds!.width).toBeLessThanOrEqual(1500);
  await page.getByRole('button', { name: /^skills\s/i }).click();

  await expect(composer.getByText('Enter sends', { exact: false })).toHaveCount(0);
  await expect(composer.getByRole('button', { name: 'Attach images or documents' })).toBeVisible();
  await expect(composer.getByRole('button', { name: 'Send', exact: true })).toBeVisible();
  await composer.getByRole('button', { name: 'Secrets for the agent' }).click();
  const popover = composer.locator('.ws-secrets-pop');
  await expect(popover).toBeVisible();
  const bounds = await popover.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(1500);
});

test('streams an answer with markdown and a cost line', async ({ page }, testInfo) => {
  await openScope(page);
  await startSession(page, 'Summarise this project.');
  await waitForAssistant(page, 'the engine is wired correctly');
  await expect(page.locator('.hl-msg-copilot .hl-prose')).toContainText('const answer = 42');
  await expect(page.locator('.hl-cost')).toContainText('$');
  // The footer keeps the context inline; credits and dollars live in the header chip, not in its details.
  await expect(page.locator('.hl-meta')).toContainText(/\d+%.*\d[\d.,k]*\/\d+k/);
  await page.getByRole('button', { name: 'Token and session details' }).click();
  await expect(page.locator('.hl-metrics-facts')).not.toContainText('$');
  await page.keyboard.press('Escape');
  // The user message is in the thread too.
  await expect(page.locator('.ws-bubble')).toContainText('Summarise this project');
  const prompt = page.locator('.ws-bubble').first();
  const promptSpacing = await prompt.evaluate((bubble) => {
    const text = bubble.querySelector('.hl-user-text')!;
    return bubble.getBoundingClientRect().height - text.getBoundingClientRect().height;
  });
  expect(promptSpacing).toBeLessThanOrEqual(12);
  const replyStyle = await page.locator('.hl-msg-copilot .hl-prose').first().evaluate((el) => {
    const style = getComputedStyle(el);
    return { fontSize: parseFloat(style.fontSize), lineHeight: parseFloat(style.lineHeight) };
  });
  expect(replyStyle.fontSize).toBeGreaterThan(13.5);
  expect(replyStyle.lineHeight / replyStyle.fontSize).toBeGreaterThanOrEqual(1.6);

  await expect(prompt).toHaveCSS('font-family', /"Source Sans 3 Variable"/);
  await expect(page.locator('.hl-msg-copilot .hl-prose').first()).toHaveCSS('font-family', /"Source Sans 3 Variable"/);
  await expect(page.locator('.hl-msg-copilot .hl-prose strong').first()).toHaveCSS('font-family', /"Source Sans 3 Variable"/);
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCSS('font-family', /"Source Sans 3 Variable"/);
  await expect(page.locator('.hl-msg-copilot pre code').first()).toHaveCSS('font-family', /monospace/);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCSS('font-family', /monospace/);
  const loadedFaces = await page.evaluate(async () => {
    const faces = await Promise.all([
      document.fonts.load('400 15px "Source Sans 3 Variable"', 'Comfortable reading'),
      document.fonts.load('700 15px "Source Sans 3 Variable"', 'ĀŁǽ'),
      document.fonts.load('italic 400 15px "Source Sans 3 Variable"', 'Comfortable reading'),
      document.fonts.load('italic 700 15px "Source Sans 3 Variable"', 'ĀŁǽ'),
    ]);
    return faces.map((group) => group.length > 0 && group.every((face) => face.status === 'loaded'));
  });
  expect(loadedFaces).toEqual([true, true, true, true]);
  await page.screenshot({ path: testInfo.outputPath('chat-reading-font.png') });

  await page.getByRole('textbox', { name: 'Message' }).fill('First line\nSecond line');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const multiline = page.locator('.ws-bubble .hl-user-text').last();
  // A sent prompt is rendered as Markdown (39dd8132) with a hard break for a typed newline, so the line break is a <br>
  // and the text content joins the two lines; the rendered text keeps them apart.
  await expect(multiline.locator('br')).toHaveCount(1);
  await expect(multiline).toHaveText('First line\nSecond line', { useInnerText: true });
  await expect(multiline).toHaveCSS('white-space', 'pre-wrap');
});

test('shows top reply actions only when the reply is tall', async ({ page }, testInfo) => {
  await openScope(page);
  await startSession(page, '[echo] A short reply.');
  await waitForAssistant(page, 'A short reply.');
  const reply = page.locator('.hl-msg-copilot').last();
  const top = reply.locator('.hl-msg-actions-top');
  const bottom = reply.locator('.hl-msg-actions-bottom');
  await reply.hover();
  await expect(top).toBeHidden();
  await expect(bottom.getByRole('button', { name: 'Quote in prompt' })).toBeVisible();
  await expect(bottom.getByRole('button', { name: /what this reply ran with/i })).toBeVisible();
  await reply.screenshot({ path: testInfo.outputPath('short-reply.png') });

  await reply.evaluate((node) => { node.style.height = '161px'; node.style.boxSizing = 'border-box'; });
  await expect(top.getByRole('button', { name: 'Quote in prompt' })).toBeVisible();
  await top.getByRole('button', { name: /what this reply ran with/i }).click();
  await expect(top.locator('.hl-msg-details')).toBeVisible();

  await reply.evaluate((node) => { node.style.height = '160px'; });
  await expect(top).toBeHidden();
  await expect(bottom.locator('.hl-msg-details')).toBeVisible();
  await page.keyboard.press('Escape');

  const longText = Array.from({ length: 10 }, (_, index) => `Paragraph ${index + 1}: This reply has enough text to need actions at both ends.`).join('\n\n');
  await page.getByRole('textbox', { name: 'Message' }).fill(`[echo] ${longText}`);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await waitForAssistant(page, 'Paragraph 10');
  const longReply = page.locator('.hl-msg-copilot').last();
  await longReply.hover();
  await expect(longReply.locator('.hl-msg-actions-top')).toBeVisible();
  await expect(longReply.locator('.hl-msg-actions-bottom')).toBeVisible();
  await longReply.screenshot({ path: testInfo.outputPath('long-reply.png') });
});

test('Clear view hides the conversation without losing it, and Clear and forget starts over', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Summarise this clear-view project.');
  await waitForAssistant(page, 'the engine is wired correctly');
  const menu = page.getByRole('button', { name: 'Rename, archive or delete' });
  await menu.click();
  await page.getByRole('menuitem', { name: 'Clear…' }).click();
  await page.getByRole('dialog', { name: 'Clear this session' }).getByRole('button', { name: /^Clear view/ }).click();
  await expect(page.getByRole('heading', { name: 'View cleared' })).toBeVisible();
  await expect(page.locator('.ws-bubble')).toHaveCount(0);
  // The view stays cleared after a reload, and the history comes back on request.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await showSessions(page);
  await page.locator('.hz-sess', { hasText: 'Summarise this clear-view project.' }).first().click();
  await expect(page.getByRole('heading', { name: 'View cleared' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Show it again' }).click();
  await expect(page.locator('.ws-bubble')).toContainText('Summarise this clear-view project');
  // Clear and forget removes the session and opens a new draft in its place.
  await menu.click();
  await page.getByRole('menuitem', { name: 'Clear…' }).click();
  await page.getByRole('dialog', { name: 'Clear this session' }).getByRole('button', { name: /^Delete history/ }).click();
  await expect(page.locator('.hz-sess', { hasText: 'Summarise this clear-view project.' })).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText('The first message starts the session')).toBeVisible({ timeout: 30_000 });
});

test('ticks several choices, rewords one inline, adds a note, and sends them together', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[ask-multi] Which parts?');
  const card = page.locator('.hl-ask');
  await expect(card).toBeVisible({ timeout: 30_000 });
  // No explanation to show: the card must not reserve room for one.
  await expect(card.locator('.hl-ask-scroll')).toHaveCount(0);
  await card.getByRole('checkbox', { name: /Tests/ }).click();
  await card.getByRole('checkbox', { name: /changelog/i }).click();
  await expect(card.getByRole('checkbox', { name: /Tests/ })).toHaveAttribute('aria-checked', 'true');
  await card.getByRole('button', { name: 'Reword this choice before sending it' }).nth(1).click();
  await card.getByRole('textbox', { name: 'Your wording of this choice' }).fill('Docs for the CLI only');
  await page.keyboard.press('Enter');
  await expect(card.getByRole('checkbox', { name: /Docs for the CLI only/ })).toHaveAttribute('aria-checked', 'true');
  await card.getByRole('textbox', { name: 'Answer' }).fill('Keep it short');
  await card.getByRole('button', { name: 'Send answer' }).click();
  await expect(card).toContainText('Docs for the CLI only');
  await expect(card).toContainText('changelog');
  await expect(card).toContainText('Keep it short');
});

test('a question shows its technical details collapsed, and each question of a batch starts collapsed', async ({ page }) => {
  await openScope(page);
  const questions = [
    { question: 'How much should I clean up?', context: 'Some old work was never merged.', details: 'See branch-one.', choices: ['Only the finished work; nothing is lost', 'Everything; unmerged work is lost'] },
    { question: 'When should I do it?', details: 'See branch-two.', choices: ['Now', 'Later'] },
  ];
  await startSession(page, `[call ask_user ${JSON.stringify({ questions })}]`);
  const card = page.locator('.hl-ask');
  await expect(card).toContainText('Some old work was never merged.', { timeout: 30_000 });
  await expect(card.getByText('See branch-one.')).toBeHidden();
  await card.getByText('Technical details').click();
  await expect(card.getByText('See branch-one.')).toBeVisible();
  await card.getByRole('button', { name: 'Next' }).click();
  await expect(card.getByText('Technical details')).toBeVisible();
  await expect(card.getByText('See branch-two.')).toBeHidden();
});

test('folds a question to its header, keeps the draft, and opens it again', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[ask] Which approach should I take?');
  const card = page.locator('.hl-ask');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await page.getByRole('radio', { name: /The focused change/ }).click();
  const full = (await card.boundingBox())!.height;
  await card.getByRole('button', { name: /Question for you/ }).click();
  await expect(card.getByRole('radio', { name: /The focused change/ })).toBeHidden();
  await expect(card).toContainText('Which approach');
  await expect(card).toContainText('draft kept');
  expect((await card.boundingBox())!.height).toBeLessThan(full / 2);
  await card.getByRole('button', { name: /Question for you/ }).click();
  await expect(card.getByRole('radio', { name: /The focused change/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(card).toContainText('The focused change');
});

test('long question choices scroll without leaving empty space below the answer actions', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 730 });
  await openScope(page);
  const question = {
    question: 'Which maintenance window should we use to restart the service?',
    choices: Array.from({ length: 10 }, (_, i) => `Restart during maintenance window ${i + 1}`),
  };
  await startSession(page, `[call ask_user ${JSON.stringify({ questions: [question] })}]`);
  const card = page.locator('.hl-ask-pinned .hl-ask');
  const choices = card.getByRole('radiogroup', { name: 'Choices' });
  await expect(choices.getByRole('radio')).toHaveCount(10, { timeout: 30_000 });
  const send = card.getByRole('button', { name: 'Send answer' });
  await expect(send).toBeVisible();

  for (const height of [730, 420]) {
    await page.setViewportSize({ width: 1280, height });
    const bottomGap = await card.evaluate((el) =>
      el.getBoundingClientRect().bottom - el.querySelector('.hl-ask-actions')!.getBoundingClientRect().bottom);
    expect(bottomGap).toBeGreaterThanOrEqual(0);
    expect(bottomGap).toBeLessThanOrEqual(12);
    await expect(send).toBeInViewport();
    expect(await choices.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  }

  await choices.getByRole('radio', { name: 'Restart during maintenance window 10' }).click();
  await expect(send).toBeEnabled();
});

test('keeps a tall pinned question inside a short zoomed pane and scrolls the card to its actions', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 340 });
  await openScope(page);
  const question = {
    context: 'On Windows, the Snap Layouts flyout appears when you hover the native maximize button on Windows 11) belongs to the OS caption buttons. With our own HTML minimize/maximize/close buttons that flyout cannot be triggered from Electron without native code; everything else stays native: resizing from edges, drag to move, drag-to-edge snap, Win+arrow snap, double-click to maximize/restore, taskbar/preview, Alt+F4, and minimize/maximize animations. The alternative is hiding the title bar but letting Windows draw its own caption buttons over our header (titleBarOverlay) — you get Snap Layouts, but the buttons are Windows-styled rather than our own compact aesthetic. I recommend our own buttons and documenting the Snap Layouts flyout as the one loss.',
    question: 'Custom window buttons cost the Windows 11 Snap Layouts hover flyout — which way do you want it?',
    choices: [
      'Own compact buttons — accept losing the Snap Layouts flyout (recommended)',
      'Keep native Windows caption buttons, only hide the title bar',
      'Keep both: own buttons inside, titleBarOverlay for snap',
    ],
  };
  await startSession(page, `[call ask_user ${JSON.stringify({ questions: [question] })}]`);
  const card = page.locator('.hl-ask-pinned .hl-ask');
  await expect(card.getByRole('radio').first()).toBeVisible({ timeout: 30_000 });
  const viewport = page.viewportSize()!;
  const box = (await card.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  await expect.poll(() => card.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  const choices = card.locator('.hl-ask-choices');
  expect(await choices.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  // Scrolling the card brings the answer actions into view and they are clickable.
  await card.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const send = card.getByRole('button', { name: 'Send answer' });
  await expect(send).toBeInViewport();
  await card.getByRole('radio', { name: /Own compact buttons/ }).click();
  await expect(send).toBeEnabled();
});

test('a batched question takes Enter as Next, with one action height and quiet answer tools', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[ask-batch]');
  const card = page.locator('.hl-ask');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText(/Question 1 of 3/i);
  // The first choice takes focus; Enter means Next here, not just toggling that choice.
  const first = card.getByRole('radio', { name: /The focused change/ });
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Enter');
  await expect(card).toContainText(/Question 2 of 3/i);
  await expect(card).toContainText('When should it ship?');
  await expect(card.getByRole('radio', { name: /As soon as it is green/ })).toBeFocused();

  // Back, Next, Let the agent decide and Dismiss and stop share one height.
  const actions = card.locator('.hl-ask-actions > button');
  await expect(actions).toHaveCount(4);
  const heights = await actions.evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);

  // The answer row's attach/settings icons and the choice's reword icon are quiet at rest.
  await expect(card.getByRole('button', { name: /^Attach images or documents$/ })).toHaveClass(/ws-btn-quiet/);
  await expect(card.getByRole('button', { name: /^Agent settings:/ })).toHaveClass(/ws-btn-quiet/);
  for (const edit of await card.getByRole('button', { name: /^Reword this choice/ }).all()) {
    await expect(edit).toHaveClass(/ws-btn-quiet/);
  }
  // Back keeps its own Enter action instead of being read as a question choice.
  await card.getByRole('button', { name: 'Back', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(card).toContainText(/Question 1 of 3/i);
});

test('asks a question and continues after the answer', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[ask] Which approach should I take?');
  const card = page.locator('.hl-ask');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText('Which approach');
  await page.getByRole('radio', { name: /The focused change/ }).click();
  await page.getByRole('button', { name: 'Send answer' }).click();
  await expect(card).toContainText('The focused change');
  await waitForAssistant(page, 'mock provider');
});

test('gates a tool call behind an approval and runs it after allowing', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[tool] run something');
  const approval = page.locator('.hl-approval');
  await expect(approval).toBeVisible({ timeout: 30_000 });
  await expect(approval).toContainText('bash');
  await page.getByRole('button', { name: 'Allow for this session' }).click();
  await expect(page.locator('.hl-tool')).toContainText('hello from the mock provider');
  await waitForAssistant(page, 'tool call finished');
});

test('folds a finished turn\'s steps to one line, opens them on a click, and the verbose switch keeps that choice', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[tool] run something folded');
  await page.getByRole('button', { name: 'Allow for this session' }).click();
  await waitForAssistant(page, 'tool call finished');
  const heads = page.locator('.hl-process-head');
  // A group is open while its turn runs and folds once the turn ends (d706bc5); the final answer stays.
  await expect(heads).toHaveCount(1);
  await expect(heads.first()).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.hl-tool')).toHaveCount(0);
  await expect(page.locator('.hl-msg-copilot', { hasText: 'tool call finished' })).toBeVisible();

  // One row opens on its own; the verbose switch changes how much it draws, never what the reader opened or folded.
  await heads.first().click();
  await expect(page.locator('.hl-tool')).toContainText('hello from the mock provider');
  const verbose = page.getByRole('switch', { name: /^verbose/i });
  await expect(verbose).toHaveAttribute('aria-checked', 'false');
  await verbose.click();
  await expect(verbose).toHaveAttribute('aria-checked', 'true');
  await expect(heads.first()).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.hl-tool')).toContainText('hello from the mock provider');
  await verbose.click();
  await expect(verbose).toHaveAttribute('aria-checked', 'false');
  await heads.first().click();
  await expect(heads.first()).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.hl-tool')).toHaveCount(0);
});

test('keeps the completed answer visible during a silent checklist reminder and after reload', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(`${ENGINE.replace('http:', 'ws:')}/events?*`, (socket) => {
    socket.connectToServer();
    sockets.push(socket);
  });
  await openScope(page);
  const created = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/scopes\/[^/]+\/sessions$/.test(response.url()));
  await startSession(page, 'Keep my completed answer visible.');
  const { id: sessionId } = await (await created).json() as { id: string };
  await waitForAssistant(page, 'mock provider');
  const answer = page.locator('[data-answer]', { hasText: 'mock provider' });
  await expect(answer).toBeVisible();
  const processHeads = page.locator('.hl-process-head');
  const originalProcessCount = await processHeads.count();
  expect(sockets).toHaveLength(1);

  const at = new Date().toISOString();
  const tools = [
    { id: 't_status', callId: 'status', name: 'mcp__howlness__openspec_status', title: 'Read reminder status' },
    { id: 't_tick', callId: 'tick', name: 'mcp__howlness__todo_tick', title: 'Tick reminder todo' },
  ];
  const tail: TimelineItem[] = [
    { kind: 'user', id: 'u_reminder', at, from: 'internal', text: '' },
    ...tools.map((tool): TimelineItem => ({ kind: 'tool', at, ...tool, ok: true })),
  ];
  const plan: SessionPlan = { goal: null, todos: [{ id: 'todo', content: 'Verify the change', status: 'completed' }] };
  const staleRead = Promise.withResolvers<void>();
  const releaseRead = Promise.withResolvers<void>();
  let reads = 0;
  await page.route(`${ENGINE}/api/sessions/${sessionId}/chat`, async (route) => {
    const response = await route.fetch();
    if (++reads === 1) {
      // The just-finished user run's refresh was already in flight when the reminder started.
      staleRead.resolve();
      await releaseRead.promise;
      await route.fulfill({ response });
      return;
    }
    const chat = await response.json() as ChatPayload;
    await route.fulfill({ response, json: { ...chat, items: [...chat.items, ...tail], plan } });
  });
  let seq = 10_000;
  const send = (event: object) => sockets[0].send(JSON.stringify({ sessionId, runId: 'reminder', seq: seq++, at, ...event }));
  send({ type: 'run.end', runId: 'original', reason: 'done' });
  await staleRead.promise;
  send({ type: 'message.user', text: '', from: 'internal' });
  send({ type: 'run.start' });
  send({ type: 'run.end', runId: 'original', reason: 'done' });
  for (const tool of tools) send({ type: 'tool.start', ...tool });
  send({ type: 'plan', plan });
  releaseRead.resolve();

  await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await expect(page.getByTitle('1 of 1 steps done')).toBeVisible();
  await expect(answer).toBeVisible();
  await expect(processHeads).toHaveCount(originalProcessCount);
  await page.screenshot({ path: testInfo.outputPath('answer-during-reminder.png') });
  send({ type: 'run.end', reason: 'done', quiet: true });
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  await expect(answer).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(answer).toBeVisible();
  await expect(page.getByTitle('1 of 1 steps done')).toBeVisible();
  await expect(processHeads).toHaveCount(originalProcessCount);
  expect(pageErrors).toEqual([]);
});

test('shows activity while a quiet completion notification is processed', async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(`${ENGINE.replace('http:', 'ws:')}/events?*`, (socket) => {
    socket.connectToServer();
    sockets.push(socket);
  });
  await openScope(page);
  const created = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/scopes\/[^/]+\/sessions$/.test(response.url()));
  await startSession(page, 'Review the release notes.');
  const { id: sessionId } = await (await created).json() as { id: string };
  await waitForAssistant(page, 'mock provider');
  expect(sockets).toHaveLength(1);

  const at = new Date().toISOString();
  let seq = 10_000;
  const send = (event: object) => sockets[0].send(JSON.stringify({ sessionId, runId: 'notification', seq: seq++, at, ...event }));
  send({
    type: 'message.user', from: 'app', text: 'howlness: The documentation session finished its turn.',
    sender: { sessionId: 'docs-session', title: 'Check the migration guide' },
  });
  send({ type: 'run.start' });

  const activity = page.getByRole('status').filter({ hasText: 'Processing notification' });
  await expect(activity).toHaveText('Processing notification…');
  const notice = page.getByRole('button', { name: 'Show the notifications and what the agent did with them' });
  await expect(notice).toHaveAttribute('aria-expanded', 'false');
  send({ type: 'tool.start', callId: 'read', name: 'read_session', title: 'Reading completion details' });
  send({ type: 'text.delta', text: 'NO_REPLY' });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath('processing-notification.png') });
  await expect(activity).toHaveText('Processing notification…');
  await expect(page.getByText('Reading completion details', { exact: true })).toHaveCount(0);
  await expect(page.getByText('NO_REPLY', { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-answer]', { hasText: 'mock provider' })).toBeVisible();

  send({ type: 'message.end', text: 'NO_REPLY' });
  send({ type: 'run.end', reason: 'done', quiet: true });
  await expect(activity).toHaveCount(0);
  await expect(page.getByText('NO_REPLY', { exact: true })).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test('notifies the desktop bridge once for each real background run', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const scope = await ensureScope();
  const created = await fetch(`${ENGINE}/api/scopes/${scope.id}/workspace-master`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  expect(created.ok).toBe(true);
  const { session: { id: sessionId, title } } = await created.json() as { session: { id: string; title: string } };
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(`${ENGINE.replace('http:', 'ws:')}/events?*`, (socket) => {
    socket.connectToServer();
    sockets.push(socket);
  });
  await openScope(page);
  await expect.poll(() => sockets.length).toBe(1);
  const notices = await page.evaluateHandle(() => {
    const received: Array<{ title: string; body: string }> = [];
    Object.assign(window, { howlness: { notify: (title: string, body: string) => received.push({ title, body }), setCounts: () => undefined } });
    return received;
  });

  const at = new Date().toISOString();
  let seq = 10_000;
  const send = (event: object) => sockets[0].send(JSON.stringify({ sessionId, seq: seq++, at, ...event }));
  const end = { type: 'run.end', reason: 'done' };
  send({ ...end, runId: 'first' });
  send({ ...end, runId: 'first' });
  send({ type: 'run.start', runId: 'reminder' });
  send({ ...end, runId: 'reminder', quiet: true });
  send({ type: 'run.start', runId: 'second' });
  send({ ...end, runId: 'first' });
  send({ ...end, runId: 'second' });
  send({ ...end, runId: 'second' });
  send({ type: 'notice', level: 'info', text: 'All synthetic events delivered' });

  await expect(page.getByText('All synthetic events delivered')).toBeVisible();
  const real = { title: 'howlness — Workspace Master finished', body: title };
  expect(await notices.jsonValue()).toEqual([real, real]);
  expect(pageErrors).toEqual([]);
});

test('starts a session from the repo or folder row, with the caret in the composer', async ({ page }) => {
  await openScope(page);
  const row = page.locator('.hz-scope-row', { hasText: scopeName }).first();
  await newSessionFromRail(page, row.locator('.hz-scope-new'));
  await expect(page.locator('.hz-id h2').last()).toHaveText(`New session · ${scopeName}`);
  // The + that opened the draft is an invitation to type.
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeFocused();
  await page.getByRole('textbox', { name: 'Message' }).fill('Hello from the row.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await waitForAssistant(page, 'mock provider');
  await expect(page.locator('.hl-session-title')).toHaveText('Hello from the row.');
});

test('starts a top-level session with + New, under No workspace', async ({ page }) => {
  await openScope(page);
  // The rail header's quiet icon button (the tooltip is its label), not a "+ New" pill.
  await page.getByRole('button', { name: /^New session, with no repo or folder/ }).click();
  await expect(page.locator('.hz-id h2').last()).toHaveText('New session · No workspace');
  // The app's own folder never becomes a workspace row; its sessions get a section of their own.
  await expect(page.locator('.hz-none-name')).toContainText('No workspace');
  await expect(page.locator('.hz-scope-row', { hasText: 'Scratch' })).toHaveCount(0);
});

test('shows every session with its emoji, in the rail and the chat header', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Name this session.');
  const row = page.locator('.hz-sess', { hasText: 'Name this session.' }).first();
  await expect(row.locator('.hz-sess-emoji')).toHaveText('💬');
  // The second line names the OpenSpec stage, not the agent (7db915f): a plain session has none.
  await expect(row.locator('.hz-sess-agent')).toHaveCount(0);
  // The same emoji prefixes the title in the chat header.
  await expect(page.locator('.hl-title-emoji')).toHaveText('💬');
});

test('shows the skills a session used, and when it used them', async ({ page }) => {
  const scope = await ensureScope();
  const created = await fetch(`${ENGINE}/api/scopes/${scope.id}/sessions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'Use the review skill.', title: 'Skill history', skills: ['pr-review'] }),
  });
  expect(created.ok).toBe(true);

  await openScope(page);
  await page.locator('.hz-sess', { hasText: 'Skill history' }).first().click();
  const button = page.locator('.hl-usage-wrap').getByRole('button', { name: '1', exact: true });
  await expect(button).toBeVisible({ timeout: 30_000 });
  // The session card itself carries no skills chip.
  await expect(page.locator('.hz-sess-skills')).toHaveCount(0);

  await button.click();
  const history = page.getByRole('dialog', { name: 'What this session used' });
  await expect(history).toBeVisible();
  await expect(history).toContainText('Skills');
  const row = history.locator('.hl-usage-row', { hasText: 'pr-review' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('picked');
});

test('deletes selected sessions, and every archived one of a scope', async ({ page }) => {
  const scope = await ensureScope();
  const create = async (title: string): Promise<{ id: string }> => {
    const response = await fetch(`${ENGINE}/api/scopes/${scope.id}/sessions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: `${title} work`, title }),
    });
    expect(response.ok).toBe(true);
    return response.json() as Promise<{ id: string }>;
  };
  await create('Bulk first');
  await create('Bulk second');
  const archived = await create('Bulk archived');
  const archivedResponse = await fetch(`${ENGINE}/api/sessions/${archived.id}/archive`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ archived: true }),
  });
  expect(archivedResponse.ok).toBe(true);

  // Deleting asks for confirmation; every dialog in this test is accepted.
  page.on('dialog', (dialog) => void dialog.accept());

  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.locator('.hz-scope', { hasText: scopeName }).first().click();
  const scopeRow = page.locator('.hz-scope-row', { hasText: scopeName }).first();
  await scopeRow.locator('.hz-scope-more').click();
  await page.getByRole('menuitem', { name: 'Select sessions' }).click();

  await page.locator('.hz-sess', { hasText: 'Bulk first' }).click();
  await page.locator('.hz-sess', { hasText: 'Bulk second' }).click();
  await expect(page.locator('.hz-bulk-count')).toHaveText('2 selected');
  await page.locator('.hz-bulk-delete').click();
  await expect(page.locator('.hz-sess', { hasText: 'Bulk first' })).toHaveCount(0);
  await expect(page.locator('.hz-sess', { hasText: 'Bulk second' })).toHaveCount(0);

  // The archived sessions of the same scope go in one click.
  const fold = page.locator('.hz-sess-archived');
  await expect(fold.locator('.hz-sess-count')).toHaveText('1');
  await fold.locator('.hz-archived-clear').click();
  await expect(page.locator('.hz-sess-archived')).toHaveCount(0);
});

test('shows queued user messages but not automatic plan reminders', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openScope(page);
  await startSession(page, '[call todo_write {"todos":[{"content":"Review the release notes","status":"in_progress"}]}]'
    + ' [call ls] [call ls] [call ls] [call ask_user {"questions":[{"question":"Ready to continue?"}]}]');
  // The seed turn writes a plan and then asks. What says it asked is the engine (the session waits for an answer), not
  // the card: a run with several sessions holds the window's chat read behind the others, and an event that lands while
  // that read is out leaves the card to the next load. A scripted turn gets 45 s elsewhere in this file.
  const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
  const sessions = async () => (await (await fetch(`${ENGINE}/api/state`, { headers })).json() as {
    sessions: Array<{ id: string; title: string; hasQuestions?: boolean }>;
  }).sessions;
  const seedTitle = '[call todo_write';
  await expect.poll(async () => (await sessions()).find(({ title }) => title.startsWith(seedTitle))?.hasQuestions, { timeout: 90_000 }).toBe(true);
  const session = (await sessions()).find(({ title }) => title.startsWith(seedTitle));
  expect(session).toBeDefined();
  // The question, like the plan, comes back from the engine on the next load.
  await page.reload({ waitUntil: 'domcontentloaded' });
  const card = page.locator('.hl-ask');
  await expect(card).toContainText('Ready to continue?', { timeout: 45_000 });
  const queue = page.locator('.hl-queue');
  await expect(queue).toHaveCount(0);
  const queued = await fetch(`${ENGINE}/api/sessions/${session!.id}/message`, {
    method: 'POST', headers, body: JSON.stringify({ text: 'Please include the migration notes.', mode: 'queue' }),
  });
  expect(queued.ok).toBe(true);
  await expect(queue).toContainText('1 queued');
  await expect(queue.locator('.hl-queue-item')).toHaveText(/Please include the migration notes/);
  await queue.screenshot({ path: testInfo.outputPath('visible-queue.png') });
  await card.getByRole('textbox', { name: 'Answer' }).fill('Yes');
  await card.getByRole('button', { name: 'Send answer' }).click();
  await waitForAssistant(page, 'Please include the migration notes');
  await expect(queue).toHaveCount(0);
  await expect(page.locator('.hl-plan')).toBeVisible();
  await expect(page.getByText(/Todo list \(shown in the session header\)|has not been touched since it was written|NO_REPLY/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('queues a prompt with a picture and sends it when the turn ends', async ({ page }) => {
  await openScope(page);
  // The mock keeps this turn running, so the next prompt has to wait in the queue.
  await startSession(page, '[slow] keep this turn going');
  const editor = page.locator('.ws-composer [data-prompt-editor]');
  const queue = page.locator('.hl-queue');
  const composer = page.locator('.ws-composer');
  const send = composer.getByRole('button', { name: /^(Queue|Send)$/ });
  await expect(send).toHaveText('Queue', { timeout: 30_000 });

  // Above Stop/Queue, at the top of the right-hand column, the context meter is still in the meta row above the
  // action buttons.
  const metricsBox = await composer.locator('.hl-meta').boundingBox();
  const stopBox = await composer.getByRole('button', { name: 'Stop', exact: true }).boundingBox();
  expect(metricsBox && stopBox).toBeTruthy();
  expect(metricsBox!.y + metricsBox!.height).toBeLessThanOrEqual(stopBox!.y + 1);

  // A picture is attached while the agent is working: the composer shows its chip, as it does for an immediate send.
  await editor.click();
  await page.keyboard.type('look at ');
  await pasteFiles(page, '.ws-composer [data-prompt-editor]', [{ name: 'queued-shot.png', type: 'image/png', base64: PICTURE_BASE64 }]);
  const composerChip = page.locator('.ws-composer .hl-chips .att-num');
  await expect(composerChip).toHaveText('#1');

  await send.click();
  // The queued row carries the file: the same chip the composer showed, under the words of the waiting prompt.
  const row = queue.locator('.hl-queue-item').first();
  await expect(row).toContainText('look at');
  await expect(row.locator('.hl-chips .att-num')).toHaveText('#1');
  await expect(row.locator('.hl-chips img')).toHaveCount(1);
  // An attachment is part of the prompt, so an empty-looking row is not queued by accident: it is still one message.
  await expect(queue.locator('.hl-queue-title')).toContainText('1 queued');

  // When the slow turn ends the queue drains: the prompt is sent with its picture, drawn in the thread like any other.
  const bubble = page.locator('.ws-bubble').last();
  await expect(bubble).toContainText('look at', { timeout: 45_000 });
  await expect(bubble.locator('.hl-chips .att-num')).toHaveText('#1');
  await expect(bubble.locator('.hl-chips img')).toHaveCount(1);
  await expect(queue).toHaveCount(0, { timeout: 45_000 });
});

// The plan opens expanded and the reader's open or folded choice follows them to the next session (bf2c8902).
test('opens session todos expanded and keeps a fold across sessions', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[plan] Check the release notes');
  const plan = page.locator('.hl-plan').getByRole('button', { name: /^Ship it: Check the release notes/ });
  const steps = page.locator('.hl-plan-todos');

  await expect(plan).toContainText('1/3');
  await expect(plan).toHaveAttribute('aria-expanded', 'true');
  await expect(steps.getByText('Make the change')).toBeVisible();
  await plan.press('Enter');
  await expect(plan).toHaveAttribute('aria-expanded', 'false');
  await expect(steps).toHaveCount(0);

  await waitForAssistant(page, 'mock provider');
  await startSession(page, '[plan] Prepare the release checklist');
  const nextPlan = page.locator('.hl-plan').getByRole('button', { name: /^Ship it: Prepare the release checklist/ });
  await expect(nextPlan).toContainText('1/3');
  await expect(nextPlan).toHaveAttribute('aria-expanded', 'false');
  await expect(steps).toHaveCount(0);
});

test('renders rich chat widgets and switches tabs', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[rich] show me everything');
  await expect(page.getByText('Release checklist')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.rich')).toHaveCount(5);
  await expect(page.locator('.rich').filter({ hasText: 'Fix the handler' })).toContainText('+1');
  await page.getByRole('tab', { name: 'After' }).click();
  await expect(page.locator('.rich-tablist')).toContainText('After');
  // The details section is text to read: it lines up with the reply's column, while a code panel uses the pane.
  const measure = (await page.locator('.hl-prose-history > p', { hasText: 'Here is a worked example' }).boundingBox())!;
  const details = (await page.locator('.rich-details').boundingBox())!;
  expect(Math.abs(details.x - measure.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(details.width - measure.width)).toBeLessThanOrEqual(1);
  await expect(page.getByText('trims the input')).toBeVisible();
});

test('renders PR, Jira and task chips with a hover card', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[chips] show me references');
  await expect(page.locator('.hl-ref-pr').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.hl-ref-jira').first()).toBeVisible();
  await expect(page.locator('.hl-ref-task').first()).toBeVisible();
  await page.locator('.hl-ref-pr').first().hover();
  await expect(page.locator('.hl-refcard')).toContainText('acme/app#21');
  await expect(page.locator('.hl-refcard')).toContainText('Open on GitHub');
  await page.mouse.move(0, 0);
  await expect(page.locator('.hl-refcard')).toHaveCount(0);
  await page.locator('.hl-ref-jira').first().hover();
});

test('draws the status block of a change from the live report', async ({ page }) => {
  const repo = (over: Record<string, unknown>) => ({
    name: 'x', self: false, host: 'github.com', repo: 'acme/x', branch: 'change/demo', current: 'change/demo', pr: null,
    failingChecks: [], pendingChecks: 0, comments: null, local: null, flags: [], ...over,
  });
  const report = {
    change: 'demo-change', title: 'Demo change', readAt: '2026-01-01T00:00:00Z', step: 'apply', label: 'Apply',
    tasks: { done: 5, total: 12 }, openSections: [{ section: '2. API', done: 1, total: 4 }], review: null,
    sessions: { total: 2, running: 0, waiting: 0 }, flags: [{ tone: 'warn', text: 'Review is older than the specs' }],
    headline: { tone: 'bad', text: '1 blocker, 2 things to look at' },
    repos: [
      repo({
        name: 'app', repo: 'acme/app', pr: { number: 21, title: 'Fix the handler', url: 'https://github.com/acme/app/pull/21', state: 'OPEN', draft: false, review: null },
        flags: [{ tone: 'bad', text: 'CI failing: unit' }, { tone: 'warn', text: '3 open comments: 3 from alice' }],
      }),
      repo({ name: 'web', repo: 'acme/web', flags: [{ tone: 'info', text: '2 unpushed commits' }] }),
      repo({ name: 'docs', repo: 'acme/docs', pr: { number: 7, title: 'Docs', url: 'https://github.com/acme/docs/pull/7', state: 'OPEN', draft: false, review: 'approved' } }),
    ],
  };
  await page.route('**/openspec/changes/demo-change/report', (route) => route.fulfill({ json: report }));
  await openScope(page);
  await startSession(page, '[status] where are we');
  const block = page.getByTestId('rich-status');
  await expect(block).toBeVisible({ timeout: 30_000 });
  await expect(block).toContainText('1 blocker, 2 things to look at');
  await expect(block).toContainText('CI failing: unit');
  await expect(block).toContainText('3 from alice');
  await expect(block).toContainText('2 unpushed commits');
  await expect(block).toContainText('All good');
  await expect(block.locator('.hl-ref-pr')).toHaveCount(2);
  await expect(block).toContainText('5/12 tasks');
});

test('quotes a selected passage into the next message', async ({ page }) => {
  await openScope(page);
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
  // The selection becomes one chip at the caret, and the same chip is in the sent message.
  const quoteChip = page.locator('.ws-composer [data-prompt-editor] .hl-pref[data-ref-kind="quote"]');
  await expect(quoteChip).toContainText('Summary');

  await page.keyboard.type(' What does that mean?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const bubble = page.locator('.ws-bubble').last();
  await expect(bubble).toContainText('What does that mean?');
  await expect(bubble.locator('.hl-pref[data-ref-kind="quote"]')).toContainText('Summary');
});

for (const kind of ['markdown', 'text'] as const) {
  test(`quotes selected ${kind} artifact text without expanding it to the whole artifact`, async ({ page }) => {
    const title = `Release readiness (${kind})`;
    const content = kind === 'markdown'
      ? '# Release readiness\n\nFinalise eligible **Draft packages** from the Package List.\n\nConfirm the selected package count.\n\nUnrelated footer must not be quoted.'
      : 'Release readiness\n\nFinalise eligible Draft packages from the Package List.\nConfirm the selected package count.\n\nUnrelated footer must not be quoted.';
    await openScope(page);
    await startSession(page, `[call publish_artifact ${JSON.stringify({ title, content, filename: `readiness.${kind === 'markdown' ? 'md' : 'txt'}` })}]`);
    await waitForAssistant(page, 'mock provider');
    const views = page.getByRole('navigation', { name: 'Scope views' });
    await views.getByRole('button', { name: /^Artifacts/ }).click();
    await page.getByRole('list', { name: 'Artifacts', exact: true }).getByRole('button', { name: title }).click();
    const reader = page.getByRole('region', { name: `Artifact ${title}`, exact: true });
    await expect(reader).toContainText('Unrelated footer must not be quoted.');
    const selectPassage = () => reader.evaluate((element, format) => {
      const range = document.createRange();
      if (format === 'markdown') {
        const paragraphs = element.querySelectorAll('.av-md p');
        range.setStart(paragraphs[0]!, 0);
        range.setEnd(paragraphs[1]!, paragraphs[1]!.childNodes.length);
      } else {
        const text = element.querySelector('.av-text')!.firstChild!;
        const value = text.textContent!;
        range.setStart(text, value.indexOf('Finalise eligible'));
        range.setEnd(text, value.indexOf('\n\nUnrelated footer'));
      }
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString().trim();
    }, kind);
    const selected = await selectPassage();
    const quote = reader.getByRole('button', { name: 'Quote selection', exact: true });
    await expect(quote).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(quote).toHaveCount(0);
    await selectPassage();
    await expect(quote).toBeVisible();
    if (kind === 'markdown') {
      await quote.focus();
      await page.keyboard.press('Enter');
    } else {
      await quote.click();
    }
    await expect(quote).toHaveCount(0);
    await views.getByRole('button', { name: 'Sessions', exact: true }).click();
    const composer = page.getByRole('group', { name: 'Message composer', exact: true });
    await expect(composer.getByRole('button', { name: `${title} (selection)`, exact: true })).toBeVisible();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Explain this passage.');
    const sending = page.waitForRequest((request) => request.method() === 'POST' && /\/api\/sessions\/[^/]+\/message$/.test(request.url()));
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const payload = (await sending).postDataJSON() as { quotes: string[] };
    expect(payload.quotes).toHaveLength(1);
    expect(payload.quotes[0]).toContain(`, selection:\n\`\`\`\n${selected}\n\`\`\``);
    expect(payload.quotes[0]).not.toContain('Unrelated footer');
    await waitForAssistant(page, 'mock provider');

    await views.getByRole('button', { name: /^Artifacts/ }).click();
    await expect(quote).toHaveCount(0);
    await reader.getByRole('button', { name: /^Quote this artifact/ }).click();
    await views.getByRole('button', { name: 'Sessions', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Explain the whole artifact.');
    const wholeSending = page.waitForRequest((request) => request.method() === 'POST' && /\/api\/sessions\/[^/]+\/message$/.test(request.url()));
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const wholePayload = (await wholeSending).postDataJSON() as { quotes: string[] };
    expect(wholePayload.quotes[0]).toContain(content);
    expect(wholePayload.quotes[0]).toContain('as it was when this message was sent');
  });
}

test('writes My Notes in one editor that is also the rendered note', async ({ page }) => {
  await openScope(page);
  await page.getByRole('button', { name: 'My Notes' }).click();
  const editor = page.getByRole('textbox', { name: 'My Notes' });
  await expect(editor).toBeVisible({ timeout: 20_000 });

  // Typed Markdown becomes formatting in the same surface, with no preview pane
  // and no Read/Write switch.
  await editor.click();
  await page.keyboard.type('# Ideas');
  await page.keyboard.press('Enter');
  await page.keyboard.type('A search over notes is the next feature.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- dark mode toggle');
  await expect(editor.locator('h1')).toHaveText('Ideas');
  await expect(editor.locator('li')).toContainText('dark mode toggle');
  await expect(page.locator('.notes-status')).toHaveText('Saved just now', { timeout: 20_000 });

  // What the engine stored is Markdown, not the editor's internal document.
  const markdown = await notesMarkdown();
  expect(markdown).toContain('# Ideas');
  expect(markdown).toContain('A search over notes is the next feature.');
  expect(markdown).toContain('- dark mode toggle');

  // The note comes back as the same rendered surface after a reload.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'My Notes' }).click();
  const reopened = page.getByRole('textbox', { name: 'My Notes' });
  await expect(reopened.locator('h1')).toHaveText('Ideas');
  await expect(reopened).toContainText('A search over notes is the next feature.');
  await expect(page.locator('.notes-render')).toHaveCount(0);
});

test('cancels a turn, edits the prompt back and deletes the cancelled message', async ({ page }) => {
  await openScope(page);
  // First turn creates the session (PI needs a moment); cancel the second turn,
  // which starts instantly and streams long enough to stop it reliably.
  await startSession(page, 'Say hello first.');
  await waitForAssistant(page, 'mock provider');

  await page.getByRole('textbox', { name: 'Message' }).fill('[slow] keep streaming until I stop you');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toBeVisible({ timeout: 20_000 });
  await stop.click();

  const cancelled = page.locator('.ws-bubble-cancelled');
  await expect(cancelled).toBeVisible({ timeout: 20_000 });
  await expect(cancelled).toContainText('[slow]');

  await page.getByRole('button', { name: 'Edit and resend' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveText(/\[slow\]/);

  await page.locator('.hl-cancelled-actions').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(cancelled).toHaveCount(0);
});

/** The model the engine has stored for the session this test is driving: the most
 *  recently touched one in the shared scope. There is no `GET /api/sessions`; the state
 *  lists sessions per scope. */
async function liveModel(): Promise<{ model: string | null; pending: string | null }> {
  const auth = { authorization: `Bearer ${TOKEN}` };
  const state = await (await fetch(`${ENGINE}/api/state`, { headers: auth })).json() as {
    scopes: Array<{ id: string; path: string }>;
  };
  const scope = state.scopes.find((item) => item.path.toLowerCase() === workspace.toLowerCase());
  if (!scope) throw new Error('the test scope is not registered');
  const listed = await (await fetch(`${ENGINE}/api/scopes/${scope.id}/sessions`, { headers: auth })).json() as {
    sessions: Array<{ model?: string | null; pendingModel?: string | null; updatedAt: string }>;
  };
  const newest = [...listed.sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  if (!newest) throw new Error('the scope has no session yet');
  return { model: newest.model ?? null, pending: newest.pendingModel ?? null };
}

/** Picks a model in the composer's model picker, while a turn is running. The prompt
 *  marks in the rail also match a loose "model" name, so this targets the picker. */
function modelPicker(page: Page) {
  return page.locator('.hl-pickers .hl-picker-btn[title^="Model"]');
}

async function pickModelWhileRunning(page: Page, name: string): Promise<void> {
  await modelPicker(page).click();
  await page.locator('.hl-picker-item', { hasText: name }).first().click();
}

test('asks what a mid-turn model switch should do, and defers it to the next prompt', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Say hello first.');
  await waitForAssistant(page, 'mock provider');
  // `mock-coder` is the model the engine starts these sessions on.
  expect((await liveModel()).model).toContain('mock-coder');

  // A slow turn, so the pick happens while the model is still thinking.
  await page.getByRole('textbox', { name: 'Message' }).fill('[slow] keep streaming while I pick a model');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 20_000 });

  await pickModelWhileRunning(page, 'Mock Alt');
  const dialog = page.getByRole('dialog', { name: 'Switch model mid-turn' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Switch to mock-alt?');
  await expect(dialog).toContainText('A turn is running on mock-coder');

  // Deferring keeps the running turn on its own model, and records what comes next.
  await dialog.getByRole('button', { name: /Use it on the next prompt/ }).click();
  await expect(dialog).toHaveCount(0);
  const deferred = await liveModel();
  expect(deferred.model).toContain('mock-coder');
  expect(deferred.pending).toContain('mock-alt');

  // The running turn finishes on the old model; the next prompt takes the new one.
  await waitForAssistant(page, /Step \d+/);
  await page.getByRole('textbox', { name: 'Message' }).fill('Which model is this now?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(async () => (await liveModel()).model, { timeout: 30_000 }).toContain('mock-alt');
  expect((await liveModel()).pending).toBeNull();
});

test('drops and pastes attachments into the composer', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Say hello first.');
  await waitForAssistant(page, 'mock provider');

  const composer = page.locator('.ws-composer');
  await dropFiles(page, '.ws-composer [data-prompt-editor]', [
    { name: 'diagram.png', type: 'image/png', base64: PICTURE_BASE64 },
    { name: 'notes.txt', type: 'text/plain', base64: Buffer.from('notes for the agent').toString('base64') },
  ]);
  await pasteFiles(page, '.ws-composer [data-prompt-editor]', [{ name: 'shot.png', type: 'image/png', base64: PICTURE_BASE64 }]);

  // A picture is its own miniature; anything else keeps a chip with its name.
  await expect(composer.locator('.att-thumb')).toHaveCount(2);
  await expect(composer.locator('.hl-chip')).toContainText('notes.txt');
  await expect(composer.getByRole('button', { name: 'Enlarge diagram.png' })).toBeVisible();
  await expect(composer.getByRole('button', { name: 'Enlarge shot.png' })).toBeVisible();
  await expect(composer.locator('.att-thumb img').first()).toHaveJSProperty('naturalWidth', 40);

  await page.getByRole('textbox', { name: 'Message' }).fill('Look at these.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const bubble = page.locator('.ws-bubble').last();
  await expect(bubble).toContainText('Look at these.');
  await expect(bubble.locator('.att-thumb')).toHaveCount(2);
  await expect(bubble.locator('.hl-chip')).toContainText('notes.txt');
});

test('turns a pasted session id into a chip with the session title and status, and offers sessions after a slash', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Remember the walrus.');
  await waitForAssistant(page, 'mock provider');
  const state = await (await fetch(`${ENGINE}/api/state`, { headers: { authorization: `Bearer ${TOKEN}` } })).json() as {
    sessions: Array<{ id: string; title: string }>;
  };
  const target = state.sessions.find((item) => item.title.includes('walrus'));
  expect(target).toBeTruthy();

  await newSessionButton(page).click();
  const editor = page.locator('.ws-composer [data-prompt-editor]');
  await editor.click();
  await editor.evaluate((element, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  }, `see ${target!.id} and ${'00000000-0000-4000-8000-000000000000'}`);
  const chips = editor.locator('.hl-pref[data-ref-kind="session"]');
  await expect(chips).toHaveCount(1);
  await expect(chips.first()).toContainText('Remember the walrus.');
  await expect(editor).toContainText('00000000-0000-4000-8000-000000000000');

  await page.keyboard.press('End');
  await page.keyboard.type(' /walrus');
  const menu = page.getByRole('listbox', { name: 'References' });
  await expect(menu.getByRole('option', { name: /walrus/ }).first()).toBeVisible();
});

test('references files and numbered attachments inline in the prompt', async ({ page }) => {
  await openScope(page);
  await newSessionButton(page).click();
  const editor = page.locator('.ws-composer [data-prompt-editor]');
  await editor.click();

  // The slash menu offers the workspace's files; Tab turns the choice into a chip.
  await page.keyboard.type('Read /READ');
  await expect(page.getByRole('listbox', { name: 'References' })).toContainText('README.md');
  // Tab is the only key that inserts a reference (6ab9e94e): Enter would send the half-typed prompt.
  await page.keyboard.press('Tab');
  await expect(editor.locator('[data-token="⟦file:README.md⟧"]')).toHaveCount(1);

  // A pasted picture lands where the cursor is, numbered #1, with its number on the attachment too.
  await page.keyboard.type(' then look at ');
  await pasteFiles(page, '.ws-composer [data-prompt-editor]', [{ name: 'shot.png', type: 'image/png', base64: PICTURE_BASE64 }]);
  await expect(editor.locator('[data-token="⟦att:1⟧"]')).toHaveCount(1);
  await expect(page.locator('.ws-composer .att-num')).toHaveText('#1');
  // The inline chip shows the picture itself, so a paste is recognised in the prompt too.
  await expect(editor.locator('.hl-pref[data-ref-kind="att"] .hl-pref-pic')).toHaveCount(1);

  // Backspace right after a chip gives its token text back to edit (the first one removes the space the chip came with).
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(editor.locator('[data-token="⟦att:1⟧"]')).toHaveCount(0);
  await expect(editor).toContainText('⟦att:1');

  // A reference to something that is gone shows as broken and is still sent.
  await editor.fill('See ⟦file:missing-file.txt⟧ please.');
  await expect(editor.locator('[data-token="⟦file:missing-file.txt⟧"]')).toHaveCount(1);
  await expect(editor.locator('.hl-pref.is-broken')).toHaveCount(1);

  // Hovering a chip shows its ×, which takes the reference out of the prompt.
  await editor.locator('.hl-pref.is-broken').hover();
  await editor.locator('.hl-pref.is-broken .hl-pref-x').click();
  await expect(editor.locator('.hl-pref.is-broken')).toHaveCount(0);
});

test('quotes a message as one chip in the prompt and sends its text to the agent', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Say hello first.');
  await waitForAssistant(page, 'mock provider');

  const editor = page.locator('.ws-composer [data-prompt-editor]');
  await editor.click();
  await page.keyboard.type('[echo] About ');
  await page.locator('.hl-msg-copilot .hl-msg-actions-bottom .hl-msg-quote').first().click();
  const chip = editor.locator('.hl-pref[data-ref-kind="quote"]');
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText('agent');
  // One chip, not the whole message pasted in as > lines.
  await expect(editor).not.toContainText('> ');

  // Hovering shows the quoted text; Backspace turns the chip back into its token text.
  await chip.hover();
  await expect(page.locator('.hl-pref-card.is-quote')).toContainText('You said');
  await page.keyboard.type(' is that right?');
  await page.keyboard.press('Enter');
  await expect(page.locator('.hl-msg-copilot').last()).toContainText('[quote 1]', { timeout: 30_000 });
  await expect(page.locator('.hl-msg-copilot').last()).toContainText('> You said');
});

test('sets what sessions may do with each CLI tool', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Capabilities', exact: true }).click();
  await page.getByRole('tab', { name: /CLI tools/ }).click();
  const group = page.getByRole('radiogroup', { name: 'kubectl access for sessions' });
  await expect(group).toBeVisible({ timeout: 45_000 });
  // Read-only is the default for kubectl, aws and gh; git keeps read/write.
  await expect(group.getByRole('radio', { name: /Read-only/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radiogroup', { name: 'Git access for sessions' }).getByRole('radio', { name: /Read\/write/ })).toHaveAttribute('aria-checked', 'true');
  await group.getByRole('radio', { name: 'Off' }).click();
  await expect(group.getByRole('radio', { name: 'Off' })).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await page.getByRole('button', { name: 'Capabilities', exact: true }).click();
  await page.getByRole('tab', { name: /CLI tools/ }).click();
  await expect(page.getByRole('radiogroup', { name: 'kubectl access for sessions' }).getByRole('radio', { name: 'Off' })).toHaveAttribute('aria-checked', 'true', { timeout: 45_000 });
  await page.getByRole('radiogroup', { name: 'kubectl access for sessions' }).getByRole('radio', { name: /Read-only/ }).click();
});

test('keeps message drafts separate across sessions and tabs', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Draft session one');
  await waitForAssistant(page, 'mock provider');
  const first = page.locator('.hz-sess', { hasText: 'Draft session one' }).first();
  await page.getByRole('textbox', { name: 'Message' }).fill('Unsent first message');
  await dropFiles(page, '.ws-composer [data-prompt-editor]', [
    { name: 'first.txt', type: 'text/plain', base64: Buffer.from('first').toString('base64') },
  ]);
  await expect(page.locator('.ws-composer')).toContainText('first.txt');

  await startSession(page, 'Draft session two');
  await waitForAssistant(page, 'mock provider');
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveText('');
  await expect(page.locator('.ws-composer')).not.toContainText('first.txt');
  await page.getByRole('textbox', { name: 'Message' }).fill('Unsent second message');
  await showSessions(page);
  await first.click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toContainText('Unsent first message');
  await expect(page.locator('.ws-composer')).toContainText('first.txt');
  await page.getByRole('button', { name: 'Source control', exact: true }).click();
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: /^Sessions/ }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toContainText('Unsent first message');
  await expect(page.locator('.ws-composer')).toContainText('first.txt');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveText('');
  await expect(page.locator('.ws-composer')).not.toContainText('first.txt');
  await page.locator('.hz-sess', { hasText: 'Draft session two' }).first().click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveText('Unsent second message');
});

test('keeps question answer drafts and attachments across navigation', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[ask] Draft question');
  const card = page.locator('.hl-ask');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.getByRole('radio', { name: /The focused change/ }).click();
  await card.getByRole('textbox', { name: 'Answer' }).fill('My answer in progress');
  await dropFiles(page, '.hl-ask', [
    { name: 'answer.txt', type: 'text/plain', base64: Buffer.from('answer').toString('base64') },
  ]);
  await expect(card).toContainText('answer.txt');
  await page.getByRole('button', { name: 'Source control', exact: true }).click();
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: /^Sessions/ }).click();
  await expect(card.getByRole('textbox', { name: 'Answer' })).toHaveText('My answer in progress');
  await expect(card.getByRole('radio', { name: /The focused change/ })).toHaveAttribute('aria-checked', 'true');
  await expect(card).toContainText('answer.txt');
  await startSession(page, 'Another question draft session');
  await expect(page.getByRole('heading', { name: 'Another question draft session' })).toBeVisible();
  await showSessions(page);
  await page.locator('.hz-sess', { hasText: 'Draft question' }).first().click();
  await expect(card.getByRole('textbox', { name: 'Answer' })).toHaveText('My answer in progress');
  await expect(card).toContainText('answer.txt');
  await card.getByRole('button', { name: 'Send answer' }).click();
  await expect(card).toContainText('My answer in progress');
});

test('keeps an upload that finishes after leaving the session tab', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Pending upload session');
  await waitForAssistant(page, 'mock provider');
  let releaseUpload!: () => void;
  let uploadStarted!: () => void;
  const started = new Promise<void>((resolve) => { uploadStarted = resolve; });
  const released = new Promise<void>((resolve) => { releaseUpload = resolve; });
  // The upload names its session in the query (?session=…), which a bare '**/api/attachments' glob does not match.
  await page.route((url) => url.pathname === '/api/attachments', async (route) => {
    const response = await route.fetch();
    uploadStarted();
    await released;
    await route.fulfill({ response });
  });
  await dropFiles(page, '.ws-composer [data-prompt-editor]', [
    { name: 'pending.txt', type: 'text/plain', base64: Buffer.from('pending').toString('base64') },
  ]);
  await started;
  await page.getByRole('button', { name: 'Source control', exact: true }).click();
  releaseUpload();
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: /^Sessions/ }).click();
  await expect(page.locator('.ws-composer')).toContainText('pending.txt');
});

test('keeps a message draft when sending fails', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Failed send session');
  await waitForAssistant(page, 'mock provider');
  await page.route('**/api/sessions/*/message', (route) => route.fulfill({
    status: 500,
    json: { error: 'Test send failure' },
  }));
  await page.getByRole('textbox', { name: 'Message' }).fill('Keep this after failure');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Test send failure')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveText('Keep this after failure');
});

test('shows an attached picture full screen and closes it on the way out', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Say hello first.');
  await waitForAssistant(page, 'mock provider');

  const composer = page.locator('.ws-composer');
  await pasteFiles(page, '.ws-composer [data-prompt-editor]', [{ name: 'shot.png', type: 'image/png', base64: PICTURE_BASE64 }]);
  const thumb = composer.getByRole('button', { name: 'Enlarge shot.png' });
  await expect(thumb).toBeVisible();
  const overlay = page.locator('.img-overlay');

  await thumb.click();
  await expect(overlay).toBeVisible();
  await expect(overlay.locator('img')).toHaveJSProperty('naturalWidth', 40);
  // The close button has the focus, so a keyboard user is one Escape away.
  await expect(page.locator('.img-overlay-close')).toBeFocused();

  // The picture itself is not a way out; the dimmed area around it is.
  await overlay.locator('img').click();
  await expect(overlay).toBeVisible();
  await page.mouse.click(6, 6);
  await expect(overlay).toHaveCount(0);

  // Escape closes it too, and the focus goes back to the picture it came from.
  await thumb.click();
  await expect(overlay).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
  await expect(thumb).toBeFocused();

  await thumb.click();
  await expect(overlay).toBeVisible();
  await page.locator('.img-overlay-close').click();
  await expect(overlay).toHaveCount(0);

  // The same picture in the sent message opens the same way.
  await page.getByRole('textbox', { name: 'Message' }).fill('Look at this.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const sent = page.locator('.ws-bubble').last();
  await expect(sent.locator('.att-thumb')).toHaveCount(1);
  await sent.getByRole('button', { name: 'Enlarge shot.png' }).click();
  await expect(overlay).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
});

test('drops and pastes attachments into a question answer', async ({ page }) => {
  await openScope(page);
  await startSession(page, '[ask] Which approach should I take?');
  const card = page.locator('.hl-ask');
  await expect(card).toBeVisible({ timeout: 30_000 });

  await pasteFiles(page, '.hl-ask [data-prompt-editor]', [{ name: 'sketch.png', type: 'image/png', base64: PICTURE_BASE64 }]);
  await dropFiles(page, '.hl-ask', [{ name: 'notes.txt', type: 'text/plain', base64: Buffer.from('notes for the agent').toString('base64') }]);
  await expect(card.locator('.att-thumb')).toHaveCount(1);
  await expect(card.locator('.hl-chip')).toContainText('notes.txt');
  await expect(card.getByRole('button', { name: 'Enlarge sketch.png' })).toBeVisible();

  await card.getByRole('button', { name: 'Send answer' }).click();
  await expect(card).toContainText('Attachments only');
  await expect(card.locator('.att-thumb')).toHaveCount(1);
  await expect(card.locator('.hl-chip')).toContainText('notes.txt');
  await waitForAssistant(page, 'mock provider');
});

test('keeps a hovered tooltip up while the thread streams, and drops it when the target scrolls away', async ({ page }) => {
  await openScope(page);
  await startSession(page, 'Say hello first.');
  await waitForAssistant(page, 'mock provider');

  // A slow turn grows the thread and pins the scroller to its end on every append.
  await page.getByRole('textbox', { name: 'Message' }).fill('[slow] keep streaming under the pointer');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toBeVisible({ timeout: 20_000 });

  // A composer control: its tip comes up and stays up while the log below the thread scrolls.
  await stop.hover();
  const tip = page.locator('.hl-tooltip');
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText('Stop the turn');
  const scroller = page.locator('.ws-messages');
  const scrolling = await scroller.evaluate((el) => el.scrollTop);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop), { timeout: 20_000 }).toBeGreaterThan(scrolling);
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText('Stop the turn');

  // A control that carries a native `title` (the session heading): the label is lifted while it is up and stays up
  // through the stream, sitting right under the heading.
  const title = page.locator('.hl-session-title');
  const titleText = await title.getAttribute('title');
  expect(titleText).toBeTruthy();
  await title.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('Double-click to rename');
  await expect(title).not.toHaveAttribute('title', /./);
  const before = await scroller.evaluate((el) => el.scrollTop);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop), { timeout: 20_000 }).toBeGreaterThan(before);
  await expect(tip).toBeVisible();
  const box = await title.boundingBox();
  const tipBox = await tip.boundingBox();
  expect(box && tipBox).toBeTruthy();
  expect(tipBox!.y - (box!.y + box!.height)).toBeGreaterThan(0);
  expect(tipBox!.y - (box!.y + box!.height)).toBeLessThan(20);
  // Leaving hands the native title back.
  await page.mouse.move(4, 4);
  await expect(tip).toBeHidden();
  await expect(title).toHaveAttribute('title', titleText!);

  // Once the turn is over, a tip on a row inside the thread goes when that row slides out from under the pointer.
  await expect(stop).toHaveCount(0, { timeout: 45_000 });
  const replied = page.locator('.hl-reply-time').last();
  await expect(replied).toBeVisible();
  await replied.hover();
  await expect(tip).toBeVisible();
  await scroller.evaluate((el) => { el.scrollTop -= 80; });
  await expect(tip).toBeHidden();
});
