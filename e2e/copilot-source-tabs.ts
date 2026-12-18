import { expect, type Page } from '@playwright/test';

/** With no workspace picked, the agent list is the one /api/state carries, so both answer with it. */
const copilotAgents = [{ id: 'copilot-agent', name: 'copilot-agent', description: 'Copilot agent', origin: 'copilot', source: '~/.copilot/agents', path: null }];

export async function mockCopilotSources(page: Page): Promise<void> {
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), backend: 'copilot', presets: copilotAgents } });
  });
  await page.route((url) => url.pathname === '/api/skills', (route) => route.fulfill({ json: {
    skills: [{ name: 'shipped-skill', description: 'Shipped skill', origin: 'builtin', source: 'Howlness', path: null }],
  } }));
  await page.route((url) => url.pathname === '/api/agents', (route) => route.fulfill({ json: { agents: copilotAgents } }));
  await page.route('**/api/copilot/resources', (route) => route.fulfill({ json: { found: true, skills: 2, agents: 1, mcp: 2 } }));
  await page.route((url) => url.pathname === '/api/mcp', (route) => route.fulfill({ json: { servers: [], errors: [] } }));
  await page.route('**/api/mcp-presets', (route) => route.fulfill({ json: { presets: [] } }));
  const resources = (kind: string) => ['Workspace', 'Plugin'].map((group) => ({
    name: `${group.toLowerCase()}-${kind}`, source: group.toLowerCase(), group, detail: `${group} resource`, enabled: true,
  }));
  const inventory = { available: true, error: null, skills: resources('skill'), mcp: resources('server') };
  await page.route('**/api/copilot/cli-resources?*', (route) => route.fulfill({ json: inventory }));
  await page.route('**/api/copilot/cli-resources/toggle', (route) => {
    const body = route.request().postDataJSON();
    const rows = body.kind === 'skill' ? inventory.skills : inventory.mcp;
    for (const row of rows) if (body.names.includes(row.name)) row.enabled = body.enabled;
    return route.fulfill({ json: { kind: body.kind, changed: body.names, failed: [] } });
  });
}

/**
 * The Copilot CLI's own groups (plugin and workspace resources) are source tabs beside Howlness's, not a second tab row
 * inside a Copilot panel (5dc325cf put one row of source tabs on every list). What the nested row used to prove is the
 * same here: an open group shows only its own rows, the filter covers every tab, and the Copilot backend offers no
 * "Import from Copilot" (it reads those resources in place).
 */
export async function checkCopilotSourceTabs(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Capabilities', exact: true }).click();
  for (const [section, tablist, filter, empty, kind] of [
    ['Skills', 'Skills source', 'Filter skills', 'No skill matches', 'skill'],
    ['MCP servers', 'MCP server source', 'Filter MCP servers', 'No MCP server matches', 'server'],
  ] as const) {
    await page.getByRole('tab', { name: new RegExp(`^${section}`) }).click();
    const tabs = page.getByRole('tablist', { name: tablist });
    // Each tab counts what the filter keeps, so match the label and any count.
    const workspace = tabs.getByRole('tab', { name: /^Workspace \d+$/ });
    const plugin = tabs.getByRole('tab', { name: /^Plugin \d+$/ });

    await workspace.click();
    await expect(workspace).toHaveAttribute('aria-selected', 'true');
    await expect(workspace).toHaveClass(/active/);
    await expect(page.getByText(`workspace-${kind}`, { exact: true })).toBeVisible();
    await expect(page.getByText(`plugin-${kind}`, { exact: true })).toHaveCount(0);
    await plugin.click();
    await expect(plugin).toHaveAttribute('aria-selected', 'true');
    await expect(plugin).toHaveClass(/active/);
    await expect(page.getByText(`plugin-${kind}`, { exact: true })).toBeVisible();
    await expect(page.getByText(`workspace-${kind}`, { exact: true })).toHaveCount(0);

    // The filter counts every tab, not only the open one, and leaves the open tab open when nothing matches.
    const filterBox = page.getByRole('textbox', { name: filter });
    await filterBox.fill('no-match');
    await expect(page.getByText(`${empty} “no-match”.`)).toBeVisible();
    await expect(plugin).toHaveAttribute('aria-selected', 'true');
    await expect(workspace).toHaveClass(/rt-none/);
    await expect(tabs.getByRole('tab')).toHaveCount(kind === 'skill' ? 3 : 2);
    await filterBox.fill('');

    if (kind === 'skill') {
      // Switched off from the group bar, the row offers Off (and Off is not on Howlness's own, which cannot be switched).
      await page.getByRole('button', { name: 'Disable all', exact: true }).click();
      await expect(plugin).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('button', { name: 'Off', exact: true })).toHaveAttribute('aria-pressed', 'false');
      await tabs.getByRole('tab', { name: 'Howlness 1', exact: true }).click();
      await expect(page.getByText('shipped-skill', { exact: true })).toBeVisible();
      await expect(page.getByText('plugin-skill', { exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Off', exact: true })).toHaveCount(0);
      await plugin.click();
    }
    await expect(page.getByRole('button', { name: /Import from Copilot/ })).toHaveCount(0);
    await page.getByRole('tab', { name: /^Personas/ }).click();
    await expect(page.getByRole('button', { name: /^copilot-agent / })).toBeVisible();
    await expect(page.getByRole('button', { name: /Import from Copilot/ })).toHaveCount(0);
    await page.getByRole('tab', { name: new RegExp(`^${section}`) }).click();
    await expect(plugin).toHaveAttribute('aria-selected', 'true');
  }
}
