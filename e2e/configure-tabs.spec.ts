import { expect, test } from '@playwright/test';
import { checkCopilotSourceTabs, mockCopilotSources } from './copilot-source-tabs';

test('Copilot Skills and MCP use nested source tabs', async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCopilotSources(page);
  await page.goto('/');
  await checkCopilotSourceTabs(page);
  expect(errors).toEqual([]);
});

test('configuration source tabs look interactive and switch sources', async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });

  const origins = ['project', 'copilot'];
  await page.route((url) => url.pathname === '/api/skills', (route) => route.fulfill({ json: {
    skills: origins.map((origin) => ({ name: `${origin}-skill`, description: 'Skill', origin, source: origin, path: null })),
  } }));
  const agents = origins.map((origin) => ({ id: `${origin}-agent`, name: `${origin}-agent`, description: 'Agent', origin, path: null }));
  await page.route((url) => url.pathname === '/api/agents', (route) => route.fulfill({ json: { agents } }));
  // With no workspace picked, the agent list is the one /api/state carries.
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), presets: agents } });
  });
  await page.route((url) => url.pathname === '/api/mcp', (route) => route.fulfill({ json: {
    servers: origins.map((origin) => ({ name: `${origin}-server`, origin, transport: 'stdio', enabled: true, trusted: true, summary: 'Server', tools: ['*'], exposure: 'direct' })),
    errors: [],
  } }));
  await page.route('**/api/mcp-presets', (route) => route.fulfill({ json: { presets: [] } }));

  await page.goto('/');
  await page.getByRole('button', { name: 'Capabilities', exact: true }).click();

  for (const [section, source, item] of [
    ['Skills', 'Skills source', 'skill'],
    ['Personas', 'Personas source', 'agent'],
    ['MCP servers', 'MCP server source', 'server'],
  ]) {
    const sectionTab = page.getByRole('tab', { name: new RegExp(`^${section}`) });
    await sectionTab.click();
    await expect(sectionTab).toHaveAttribute('aria-selected', 'true');
    await expect(sectionTab).toHaveClass(/(?:^|\s)on(?:\s|$)/);
    await expect(page.getByRole('tablist', { name: 'Resource type' }).locator('.hl-tab.on')).toHaveCount(1);
    // One row of source tabs per list (5dc325cf): the workspace's own resources sit beside the Copilot folder's.
    const tabs = page.getByRole('tablist', { name: source });
    const project = tabs.getByRole('tab', { name: /^Workspace \d+$/ });
    const copilot = tabs.getByRole('tab', { name: /^Copilot Personal \d+$/ });
    await expect(project).toBeVisible();
    await expect(copilot).toHaveCSS('cursor', 'pointer');
    await expect(copilot).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await copilot.click();
    await expect(copilot).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: new RegExp(`^copilot-${item}\\b`) })).toBeVisible();
    await project.click();
    await expect(project).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: new RegExp(`^project-${item}\\b`) })).toBeVisible();
  }
});

test('Agentic hooks lists existing hooks and opens a separate creation view', async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Capabilities', exact: true }).click();
  await page.getByRole('tab', { name: /^Agentic hooks/ }).click();

  const list = page.getByRole('region', { name: 'Agentic hooks', exact: true });
  const newHook = list.getByRole('button', { name: 'New hook' });
  const brainstorm = page.getByRole('region', { name: 'Brainstorm an agentic hook' });
  const when = brainstorm.getByRole('textbox', { name: 'When should it run?' });
  await expect(brainstorm).toBeHidden();

  const commitReview = list.getByRole('button', { name: /^Review the diff before commit/ });
  await expect(commitReview).toBeVisible();
  await expect(list.getByRole('button', { name: /^Secret guard/ })).toHaveCount(0);
  const filter = list.getByPlaceholder('Filter hooks');
  await filter.fill('before commit');
  await commitReview.click();
  const inlineEditor = list.getByRole('form', { name: 'Edit Review the diff before commit' });
  await inlineEditor.getByRole('textbox', { name: 'Name', exact: true }).fill('Unsaved review name');

  await newHook.press('Enter');
  await expect(list).toBeHidden();
  const back = brainstorm.getByRole('button', { name: 'Back to hooks' });
  await expect(back).toBeFocused();
  await when.fill('Before a final answer');
  await back.click();
  await expect(newHook).toBeFocused();
  await expect(filter).toHaveValue('before commit');
  await expect(inlineEditor.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Unsaved review name');

  await newHook.click();
  await expect(when).toHaveValue('Before a final answer');
  await brainstorm.getByRole('button', { name: 'Build manually' }).click();
  const manual = page.getByRole('form', { name: 'New agentic hook' });
  await expect(brainstorm).toBeHidden();
  await expect(list).toBeHidden();
  const name = manual.getByRole('textbox', { name: 'Name', exact: true });
  await expect(name).toBeFocused();
  await name.fill('Review reminder');
  await manual.getByRole('button', { name: 'Add a note' }).click();
  await manual.getByRole('button', { name: 'Create hook' }).click();
  await expect(manual).toBeHidden();
  await expect(list.getByRole('tab', { name: /^Your library/ })).toHaveAttribute('aria-selected', 'true');
  await list.getByRole('button', { name: /^Review reminder/ }).click();
  await expect(list.getByRole('form', { name: 'Edit Review reminder' })).toBeVisible();

  await newHook.click();
  const started = page.waitForRequest((request) => request.method() === 'POST' && /\/api\/scopes\/[^/]+\/sessions$/.test(new URL(request.url()).pathname));
  await brainstorm.getByRole('button', { name: 'Brainstorm agentic hook' }).click();
  expect((await started).postDataJSON()).toMatchObject({ title: 'Agentic hook', prompt: expect.stringContaining('Before a final answer') });
  await expect(page.getByRole('tab', { name: /^Agentic hooks/ })).toBeHidden();
});
