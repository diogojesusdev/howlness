<script lang="ts">
  import HarnessBanner from './lib/components/HarnessBanner.svelte';
  import HarnessPage from './lib/components/HarnessPage.svelte';
  import Icon from './lib/components/Icon.svelte';
  import ReviewsPage from './lib/components/ReviewsPage.svelte';
  import SettingsPage from './lib/components/SettingsPage.svelte';
  import TopBar from './lib/components/TopBar.svelte';
  import Toasts from './lib/components/Toasts.svelte';
  import { store } from './lib/store.svelte';
</script>

<div class="hl-app">
  <!-- One header cell for the grid: the bar and the self-update banner stack inside it. -->
  <div class="hl-header">
    <TopBar />
    <HarnessBanner />
  </div>
  <main class="hl-page">
    {#if store.error}
      <div class="hl-empty">
        <div class="hl-empty-card">
          {#if store.node && !store.node.found}
            <h2>Node.js is required</h2>
            <p>howlness runs its engine on Node.js <strong>{store.node.requirement} or newer</strong>, and this machine does not have it (or it is older).</p>
            {#if store.node.version}
              <p class="small">Found: <code>{store.node.version}</code>{#if store.node.path} at <code>{store.node.path}</code>{/if}</p>
            {/if}
            <p class="small">Install it with either of these, then press Check again:</p>
            <p><code>winget install OpenJS.NodeJS.LTS</code></p>
            <p class="small">or download the LTS installer from nodejs.org. If Node lives somewhere unusual, set the <code>HOWLNESS_NODE</code> environment variable to its <code>node.exe</code>.</p>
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
            <button type="button" class="ws-btn-small" onclick={() => store.boot()}>
              <Icon name="rotate-cw" size={14} />Check again
            </button>
          </div>
        </div>
      </div>
    {:else if store.loading}
      <div class="hl-empty"><div class="hl-empty-card"><span class="ws-spinner"></span><p>Starting the engine…</p></div></div>
    {:else if store.tab === 'settings'}
      <SettingsPage />
    {:else if store.tab === 'reviews'}
      <ReviewsPage />
    {:else}
      <HarnessPage />
    {/if}
  </main>
  <Toasts />
</div>
