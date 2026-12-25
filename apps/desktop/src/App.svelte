<script lang="ts">
import Card from './lib/ui/Card.svelte';
import Button from './lib/ui/Button.svelte';
  import SharedSessionsPage from './lib/components/SharedSessionsPage.svelte';
  import { sharedConnection } from './lib/sharedConnection.svelte';
  import WorkspacePage from './lib/components/WorkspacePage.svelte';
  import { isMac } from './lib/platform';
  import Icon from './lib/components/Icon.svelte';
  import Lazy from './lib/components/Lazy.svelte';
  import TopBar from './lib/components/TopBar.svelte';
  import EngineLoading from './lib/components/EngineLoading.svelte';
  import UpdateBanner from './lib/components/UpdateBanner.svelte';
  import RefHover from './lib/components/RefHover.svelte';
  import ConfirmHost from './lib/ui/ConfirmHost.svelte';
  import Toasts from './lib/components/Toasts.svelte';
  import Tooltip from './lib/components/Tooltip.svelte';
  import ResourceViewer from './lib/components/ResourceViewer.svelte';
  import NewChangeHost from './lib/openspec/NewChangeHost.svelte';
  import { store } from './lib/store.svelte';
  import { screens } from './lib/screens';
  import { overlays } from './lib/overlays.svelte';
  import { globalAction } from './lib/shortcuts';
  import { view } from './lib/view.svelte';

  view.apply();
  function shortcut(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    const action = globalAction(event, { typing: !!target?.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor'), shell: !!target?.closest?.('.xterm') });
    // A dialog keeps the keyboard to itself; only the search box may close itself with its own keys.
    if (!action || (document.querySelector('[data-hl-dialog]') && !(action.do === 'search' && overlays.search))) return;
    event.preventDefault();
    if (action.do === 'search') overlays.search = !overlays.search;
    else if (action.do === 'shortcuts') overlays.shortcuts = true;
    else if (action.do === 'view') store.pickMainView(action.index);
  }

  let visitedReviews = $state(false);
  let visitedShared = $state(false);
  $effect(() => {
    if (store.tab === 'reviews') visitedReviews = true;
    if (store.tab === 'shared') visitedShared = true;
  });
</script>

<svelte:window onkeydown={shortcut} />

<div class="hl-app">
  <!-- One header cell for the grid: the bar and its status chips stack inside it. -->
  <div class="hl-header">
    <TopBar />
    <UpdateBanner />
  </div>
  <main class="hl-page">
    {#if visitedShared}
      <div class="page-view" hidden={store.tab !== 'shared'}>
        {#key sharedConnection.url}
          <SharedSessionsPage visible={store.tab === 'shared'} />
        {/key}
      </div>
    {/if}
    {#if store.error && store.tab !== 'shared'}
      <div class="hl-empty">
        <Card variant="empty">
          {#if store.node && !store.node.found}
            <h2>Node.js is required</h2>
            <p>howlness runs its engine on Node.js <strong>{store.node.requirement} or newer</strong>, and this machine does not have it (or it is older).</p>
            {#if store.node.version}
              <p class="small">Found: <code>{store.node.version}</code>{#if store.node.path} at <code>{store.node.path}</code>{/if}</p>
            {/if}
            <p class="small">Install it with either of these, then press Check again:</p>
            <p><code>{isMac ? 'brew install node' : 'winget install OpenJS.NodeJS.LTS'}</code></p>
            <p class="small">or download the LTS installer from nodejs.org. If Node lives somewhere unusual, set the <code>HOWLNESS_NODE</code> environment variable to its <code>{isMac ? 'node' : 'node.exe'}</code>.</p>
            {#if store.node.error}<p class="small ws-faint">{store.node.error}</p>{/if}
          {:else if store.node?.found}
            <h2>The engine did not start</h2>
            <p>{store.error}</p>
            <p class="small">Node <code>{store.node.version}</code> was found at <code>{store.node.path}</code>, so this is an engine problem, not a setup one. The engine log is in the app's data folder.</p>
          {:else}
            <h2>Cannot reach the engine</h2>
            <p>{store.error}</p>
            <p class="small">In the desktop app the engine starts automatically; in development run <code>npm run dev</code>.</p>
          {/if}
          <div class="hl-keys">
            <Button onclick={() => store.boot()}>
              <Icon name="rotate-cw" size={14} />Check again
            </Button>
          </div>
        </Card>
      </div>
    {:else if store.loading && store.tab !== 'shared'}
      <EngineLoading />
    {:else if !store.error && !store.loading}
      <div class="page-view" hidden={store.tab !== 'workspace'}>
        <WorkspacePage />
      </div>
      {#if visitedReviews}
        <div class="page-view" hidden={store.tab !== 'reviews'}>
          <Lazy load={screens.reviews} props={{}} />
        </div>
      {/if}
      {#if store.tab === 'settings'}
        <Lazy load={screens.settings} props={{}} />
      {/if}
    {/if}
  </main>
  <RefHover />
  <ResourceViewer />
  <!-- The New-change flow's Jira dialog lives here, so the header button and the rail's + menu both use the one copy. -->
  <NewChangeHost />
  <ConfirmHost />
  <Toasts />
  <Tooltip />
</div>

<style>
  .page-view { display: grid; min-width: 0; min-height: 0; }
  .page-view[hidden] { display: none; }
</style>
