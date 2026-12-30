/**
 * Pages and scope tabs the first screen does not show, loaded on first use through `Lazy.svelte`.
 *
 * In development every module the page imports is compiled by Vite before the window can appear, so keeping these
 * out of the first load shortens the loader screen; in the built app they become separate chunks. They are
 * prefetched once the page is up, so opening one later does not wait either.
 */
export const screens = {
  reviews: () => import('./components/ReviewsPage.svelte'),
  settings: () => import('./components/SettingsPage.svelte'),
  source: () => import('./components/SourceControl.svelte'),
  retro: () => import('./openspec/OpenSpecRetro.svelte'),
  validate: () => import('./openspec/OpenSpecValidation.svelte'),
  terminal: () => import('./components/TerminalPanel.svelte'),
  repoArtifacts: () => import('./components/RepoArtifacts.svelte'),
  notes: () => import('./components/Notes.svelte'),
  memory: () => import('./components/Memory.svelte'),
  workspaceCost: () => import('./components/costs/CostOverview.svelte'),
  cost: () => import('./components/costs/CostPage.svelte'),
  userMemory: () => import('./components/UserMemory.svelte'),
  workspaceSettings: () => import('./components/WorkspaceSettings.svelte'),
  artifacts: () => import('./components/Artifacts.svelte'),
};

/** Loads every screen in the background, after the first one has rendered. */
export function prefetchScreens(delayMs = 1500): void {
  setTimeout(() => {
    const run = () => {
      for (const load of Object.values(screens)) void load().catch(() => undefined);
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 5000 });
    else run();
  }, delayMs);
}
