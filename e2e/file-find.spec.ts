import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { newSessionFromRail } from './rail-new';

const token = process.env.E2E_TOKEN ?? 'e2e-token';
const enginePort = Number(process.env.E2E_ENGINE_PORT ?? 8796);
const workspace = path.join(process.env.E2E_WORKSPACE!, 'file-find');
const document = '# Release notes\n\nSearch **needle** in this document.\n\nA second NEEDLE finishes the release.\n';
const find = (page: Page) => page.getByRole('textbox', { name: 'Find in file', exact: true });
const count = (page: Page) => page.locator('.file-find .hl-find-count');
const problems = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  problems.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/favicon/.test(message.location().url)) errors.push(message.text());
  });
  await page.addInitScript(({ port, token }) => {
    Object.assign(window, { __HOWLNESS_ENGINE__: { port, token } });
  }, { port: enginePort, token });
});

test.afterEach(async ({ page }) => {
  expect(problems.get(page)).toEqual([]);
});

async function capture(page: Page, name: string) {
  const bar = page.locator('.file-find');
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  await bar.screenshot({ path: test.info().outputPath(`${name}-detail.png`) });
  if (process.env.HOWLNESS_UI_AUDIT) {
    await page.evaluate(() => Object.assign(window, { __uiAudit: { root: '.file-find' } }));
    const audit = await page.evaluate(fs.readFileSync(process.env.HOWLNESS_UI_AUDIT, 'utf8'));
    fs.writeFileSync(test.info().outputPath(`${name}-audit.json`), JSON.stringify(audit, null, 2));
    await test.info().attach(`${name}-audit`, { body: JSON.stringify(audit, null, 2), contentType: 'application/json' });
    await page.evaluate(() => { window.document.documentElement.style.filter = 'blur(6px)'; });
    try {
      await page.screenshot({ path: test.info().outputPath(`${name}-hierarchy.png`) });
    } finally {
      await page.evaluate(() => { window.document.documentElement.style.filter = ''; });
    }
  }
}

async function mountViewer(page: Page, module: string, props: Record<string, unknown>) {
  await page.goto('/');
  await page.evaluate(async ({ module, props }) => {
    const target = window.document.createElement('section');
    target.id = 'find-fixture';
    target.style.cssText = 'position:fixed;inset:80px 24px 24px;z-index:5000;background:var(--bg);overflow:auto;padding:16px';
    window.document.body.append(target);
    // `/@id/` asks Vite to resolve the bare package itself. The pre-bundled file used to live at
    // /node_modules/.vite/deps/svelte.js, which a checkout that ran the app before apps/desktop/vite.config.ts moved
    // its cache (a48d34fe) still carries and a fresh `npm ci` does not: on CI that import 404'd.
    const { mount } = await import('/@id/svelte');
    const { default: component } = await import(module);
    mount(component, {
      target,
      props: {
        ...props,
        ...(props.edit ? { edit: { ...props.edit as object, save: async () => ({ etag: 'saved' }), reload: async () => {} } } : {}),
        onChange: (value: string) => { target.dataset.value = value; },
        onClose: () => { target.dataset.closed = 'true'; },
      },
    });
  }, { module, props });
}

test('Files searches the open document, preserves edits, and resets for another file', async ({ page }) => {
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'SEARCH.md'), document);
  fs.writeFileSync(path.join(workspace, 'source.ts'), 'const first = "needle";\nconst second = "NEEDLE";\n');
  const response = await fetch(`http://127.0.0.1:${enginePort}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: workspace }),
  });
  expect(response.ok).toBe(true);
  const scope = await response.json() as { id: string };
  await page.addInitScript((id) => localStorage.setItem('howlness.scope', id), scope.id);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Scope views' }).getByRole('button', { name: 'Files', exact: true }).click();
  await page.locator('[data-path="SEARCH.md"] .hl-tree-row').click();
  const rich = page.getByRole('textbox', { name: 'Edit SEARCH.md', exact: true });
  await rich.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Unsaved words.');
  const edited = await rich.innerHTML();
  await page.keyboard.press('Control+f');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  await page.keyboard.press('Enter');
  await expect(count(page)).toHaveText('2 of 2');
  await page.keyboard.press('Shift+F3');
  await expect(count(page)).toHaveText('1 of 2');
  await expect(rich).toHaveJSProperty('innerHTML', edited);
  await capture(page, 'files-markdown-find');
  await page.keyboard.press('Escape');
  await expect(find(page)).toHaveCount(0);
  await expect(rich).toContainText('Unsaved words.');
  await expect(rich).toBeFocused();
  await page.locator('[data-path="SEARCH.md"] .hl-tree-row').focus();
  await page.keyboard.press('Control+f');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  await page.keyboard.press('Escape');

  await page.locator('[data-path="source.ts"] .hl-tree-row').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard', exact: true }).click();
  const code = page.getByRole('textbox', { name: 'Edit source.ts', exact: true });
  await expect(code).toHaveValue('const first = "needle";\nconst second = "NEEDLE";\n');
  await code.fill('needle\n' + 'long line\n'.repeat(100) + 'NEEDLE\n');
  const value = await code.inputValue();
  await page.keyboard.press('Control+f');
  await expect(find(page)).toHaveValue('');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  await page.keyboard.press('F3');
  await expect(count(page)).toHaveText('2 of 2');
  expect(await code.evaluate((node: HTMLTextAreaElement) => node.scrollTop)).toBeGreaterThan(0);
  expect(await code.evaluate((node: HTMLTextAreaElement) => node.value.slice(node.selectionStart, node.selectionEnd))).toBe('NEEDLE');
  await expect(code).toHaveValue(value);
  const revised = value + 'another needle';
  await code.fill(revised);
  await expect(count(page)).toHaveText('2 of 3');
  await find(page).focus();
  await find(page).fill('not present');
  await expect(count(page)).toHaveText('no results');
  await page.setViewportSize({ width: 720, height: 760 });
  await capture(page, 'files-code-no-results-narrow');
  await page.keyboard.press('Escape');
  await expect(code).toHaveValue(revised);
  await expect(code).toBeFocused();
});

test('document modal owns Ctrl+F even before a click and Escape closes only find', async ({ page }) => {
  await mountViewer(page, '/src/lib/openspec/TextOverlay.svelte', { title: 'Review.md', text: document });
  const modal = page.getByRole('dialog', { name: 'Review.md' });
  await expect(modal).toBeVisible();
  await page.keyboard.press('Control+f');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  expect(await page.evaluate(() => CSS.highlights.get('hl-file-find')?.size)).toBe(2);
  await page.keyboard.press('Shift+Enter');
  await expect(count(page)).toHaveText('2 of 2');
  await find(page).fill('release');
  await expect(count(page)).toHaveText('1 of 2');
  await capture(page, 'document-modal-find');
  await page.keyboard.press('Escape');
  await expect(find(page)).toHaveCount(0);
  await expect(modal).toBeVisible();
  expect(await page.evaluate(() => CSS.highlights.has('hl-file-find'))).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.locator('#find-fixture')).toHaveAttribute('data-closed', 'true');
});

test('rich editor finds across inline markup without changing content or undo', async ({ page }) => {
  await mountViewer(page, '/src/lib/components/MarkdownSurface.svelte', {
    label: 'Draft.md', text: 'Find **need**le here.\n\nAnother needle.\n',
  });

  const rich = page.getByRole('textbox', { name: 'Draft.md', exact: true });
  await rich.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' unsaved');
  const edited = await rich.innerHTML();
  await page.keyboard.press('Meta+f');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  await expect(rich).toHaveJSProperty('innerHTML', edited);
  await page.keyboard.press('Escape');
  await rich.focus();
  await page.keyboard.press('Control+z');
  await expect(rich).not.toContainText('unsaved');
});

test('editable document modal keeps the draft while finding and closing the bar', async ({ page }) => {
  await mountViewer(page, '/src/lib/openspec/TextOverlay.svelte', {
    title: 'tasks.md', text: document, edit: { etag: 'seed' },
  });
  const rich = page.getByRole('textbox', { name: 'Edit tasks.md', exact: true });
  await rich.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' draft');
  const edited = await rich.innerHTML();
  await page.keyboard.press('Control+f');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'tasks.md' })).toBeVisible();
  await expect(rich).toHaveJSProperty('innerHTML', edited);
});

test('file diffs search full context without matching their line-number gutters', async ({ page }) => {
  await mountViewer(page, '/src/lib/components/FileDiff.svelte', {
    path: 'example.ts',
    content: 'const needle = 1;\nconst NEEDLE = 2;\n',
    patch: '@@ -1 +1,2 @@\n const needle = 1;\n+const NEEDLE = 2;\n',
  });
  await page.locator('#find-fixture .fd-text').first().click();
  await page.keyboard.press('Control+f');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  await page.keyboard.press('Enter');
  await expect(count(page)).toHaveText('2 of 2');
  await find(page).fill('1122');
  await expect(count(page)).toHaveText('no results');
});

test('embedded source snippets exclude line numbers and keep session highlights separate', async ({ page }) => {
  await mountViewer(page, '/src/lib/components/FileSnippet.svelte', {
    snippet: {
      status: 'ok', path: 'example.ts', from: 18, to: 19, total: 19, clamped: false,
      lines: ['const needle = 1;', 'const NEEDLE = 2;'], all: [], referenced: { from: 18, to: 19 },
    }, limit: 1,
  });
  await page.locator('#find-fixture .fs-t').first().click();
  await page.keyboard.press('Control+f');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  await page.evaluate(async () => {
    const { paintHighlights } = await import('/src/lib/findDom.ts');
    const range = window.document.createRange();
    range.selectNodeContents(window.document.querySelector('.fs-t')!);
    paintHighlights([range], range);
  });
  await find(page).fill('18');
  await expect(count(page)).toHaveText('no results');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => CSS.highlights.has('hl-find'))).toBe(true);
});

test('session Ctrl+F still uses session search outside a file viewer', async ({ page }) => {
  fs.mkdirSync(workspace, { recursive: true });
  const response = await fetch(`http://127.0.0.1:${enginePort}/api/scopes`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'folder', path: workspace }),
  });
  expect(response.ok).toBe(true);
  const scope = await response.json() as { id: string };
  await page.addInitScript((id) => localStorage.setItem('howlness.scope', id), scope.id);
  await page.goto('/');
  await newSessionFromRail(page, page.locator('.hz-scope-row', { hasText: 'file-find' }).first().locator('.hz-scope-new'));
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill('session needle');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.ws-msg-user').last()).toContainText('session needle');
  await composer.focus();
  await page.keyboard.press('Control+f');
  const search = page.getByRole('textbox', { name: 'Find in session', exact: true });
  await search.fill('needle');
  await expect(page.locator('.hl-find-count')).toHaveText(/1 of [1-9]\d*/);
  await expect(find(page)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('session-find-reference.png') });

  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toHaveCount(0);

  // The prompt and the reply that quotes it: stepping goes forward, back and around.
  const hits = page.locator('.hl-find-count');
  await expect(hits).toHaveText('1 of 2');
  await search.press('Enter');
  await expect(hits).toHaveText('2 of 2');
  await search.press('Enter');
  await expect(hits).toHaveText('1 of 2');
  await search.press('Shift+Enter');
  await expect(hits).toHaveText('2 of 2');

  // A new prompt adds a hit and its reply streams in: the reader stays on the hit they were on.
  await composer.fill('[slow] another needle');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(stop).toBeVisible();
  await expect(hits).toHaveText('2 of 3');
  await expect(stop).toHaveCount(0);
  await expect(hits).toHaveText('2 of 3');
  await search.focus();
  await search.press('Enter');
  await expect(hits).toHaveText('3 of 3');

  // Clearing the view takes every hit away; the search starts over when they come back.
  await page.screenshot({ path: test.info().outputPath('session-find-stepped.png') });
  await page.getByRole('button', { name: 'Clear…', exact: true }).click();
  await page.getByRole('dialog', { name: 'Clear this session' }).getByRole('button', { name: /^Clear view/ }).click();
  await expect(hits).toHaveText('no results');
  await page.getByRole('button', { name: 'Show it again' }).click();
  await search.press('Enter');
  await expect(hits).toHaveText('1 of 3');
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
});

test('notes search is local and does not save the document', async ({ page }) => {
  let saves = 0;
  await page.route('**/api/scopes/find-notes/notes', async (route) => {
    if (route.request().method() === 'PUT') saves += 1;
    await route.fulfill({ json: { content: document, updatedAt: null } });
  });
  await mountViewer(page, '/src/lib/components/Notes.svelte', { scopeId: 'find-notes' });
  const notes = page.locator('#find-fixture').getByRole('textbox', { name: 'My notes', exact: true });
  await notes.click();
  const original = await notes.innerHTML();
  await page.keyboard.press('Control+f');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  await page.keyboard.press('F3');
  await expect(count(page)).toHaveText('2 of 2');
  await expect(notes).toHaveJSProperty('innerHTML', original);
  await page.keyboard.press('Escape');
  expect(saves).toBe(0);
});

test('resource documents reuse file search without closing their viewer', async ({ page }) => {
  await page.route('**/api/resources/view?*', (route) => route.fulfill({
    json: { name: 'release-guide', path: 'SKILL.md', dir: null, markdown: document },
  }));
  await page.goto('/');
  await page.evaluate(async () => {
    const { viewResource } = await import('/src/lib/resourceView.svelte.ts');
    viewResource({ kind: 'skill', name: 'release-guide' });
  });
  const viewer = page.getByTestId('resource-viewer');
  await expect(viewer).toContainText('Search needle');
  await page.keyboard.press('Control+f');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  await page.keyboard.press('Escape');
  await expect(viewer).toBeVisible();
});

test('read-only code editor scrolls horizontally to a distant match', async ({ page }) => {
  await mountViewer(page, '/src/lib/components/CodeEditor.svelte', {
    label: 'Wide file', readonly: true, value: 'needle ' + 'x'.repeat(1000) + ' NEEDLE',
  });
  const code = page.getByRole('textbox', { name: 'Wide file', exact: true });
  await code.click();
  const original = await code.inputValue();
  await page.keyboard.press('Control+f');
  await find(page).fill('needle');
  await expect(count(page)).toHaveText('1 of 2');
  await page.keyboard.press('Enter');
  await expect(count(page)).toHaveText('2 of 2');
  expect(await code.evaluate((node: HTMLTextAreaElement) => node.scrollLeft)).toBeGreaterThan(0);
  await expect(code).toHaveValue(original);
  await page.locator('#find-fixture').evaluate((node: HTMLElement) => {
    node.style.right = 'auto';
    node.style.width = '200px';
    window.dispatchEvent(new Event('resize'));
  });
  await capture(page, 'narrow-embedded-readonly');
});
