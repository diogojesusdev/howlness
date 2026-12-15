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
  await page.getByRole('button', { name: 'Customize', exact: true }).click();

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
    const tabs = page.getByRole('tablist', { name: source });
    const project = tabs.getByRole('tab', { name: /Current Session Workspace/ });
    const copilot = tabs.getByRole('tab', { name: /Copilot/ });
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
