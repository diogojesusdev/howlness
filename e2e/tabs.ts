import type { Page } from '@playwright/test';

/**
 * The workspace's extra tabs (Retro, Artifacts, My Notes, Terminal, Memory, Workspace settings)
 * sit behind a remembered ⋯ toggle. Specs that open them start with it expanded.
 */
export async function expandWorkspaceTabs(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('howlness.workspaceTabsExpanded', '1'));
}
