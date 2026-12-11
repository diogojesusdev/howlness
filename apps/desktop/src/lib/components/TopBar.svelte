<script lang="ts">
import { store } from '../store.svelte';
import { isDesktop } from '../boot';
import { openInBrowser } from '../shell';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let busyTab = $state<'reviews' | null>(null);

/** Readiness is backend-specific: an OpenRouter key, or a working Copilot CLI. */
const backend = $derived(store.app?.backend ?? store.app?.settings.backend ?? 'openrouter');
const copilot = $derived(store.app?.copilot ?? null);
/** The runtime the open session runs on, or the one new sessions get when none is open. */
const runtime = $derived(store.activeSession?.backend ?? backend);
const runtimeTitle = $derived(`${store.activeSession ? 'This session runs' : 'New sessions run'} on ${runtime === 'copilot'
  ? 'the GitHub Copilot CLI'
  : 'the PI agent loop (OpenRouter)'}`);
const copilotReady = $derived(!!copilot?.installed && !!copilot?.signedIn);
const copilotWarning = $derived.by(() => {
  if (!copilot || !copilot.installed) return 'The GitHub Copilot CLI was not found on this machine. Finish the setup in Settings.';
  if (!copilot.signedIn) return 'The GitHub Copilot CLI is not signed in. Finish the setup in Settings.';
  return '';
});

async function go(tab: 'workspace' | 'reviews' | 'configure' | 'settings') {
  store.tab = tab;
  if (tab !== 'reviews') return;
  // The review list comes from `gh` over the network: show the wait on the tab itself.
  if (store.reviews.length > 0) return;
  busyTab = 'reviews';
  try {
    await store.loadReviews();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busyTab = null;
  }
}

async function openBrowser() {
  try {
    await openInBrowser();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}
</script>

<header class="hl-top">
  <div class="hl-brand">
    <span class="hl-logo" aria-hidden="true">◇</span>
    <span>howlness</span>
  </div>
  <nav class="hl-tabs" aria-label="Sections">
    <button type="button" class="hl-tab" class:on={store.tab === 'workspace'} onclick={() => go('workspace')}>
      <Icon name="panels-top-left" size={15} />
      Workspace
      {#if store.waitingCount > 0}<span class="ws-tab-badge warn" title="Questions or approvals for you">{store.waitingCount}</span>{/if}
    </button>
    <button type="button" class="hl-tab" class:on={store.tab === 'reviews'} onclick={() => go('reviews')} title="Pull request reviews">
      {#if busyTab === 'reviews'}<Spinner size={13} />{:else}<Icon name="git-pull-request" size={15} />{/if}
      PR Reviews
    </button>
  </nav>
  <div class="hl-top-right">
    {#if backend === 'copilot'}
      {#if !copilotReady}
        <button type="button" class="ws-chip warn" title={copilotWarning} onclick={() => go('settings')}>
          <Icon name="terminal" size={12} />Copilot CLI not ready
        </button>
      {/if}
    {:else if store.app && !store.app.openrouter && !store.app.mock}
      <button type="button" class="ws-chip warn" title="Add an OpenRouter key in Settings" onclick={() => go('settings')}>
        <Icon name="key-round" size={12} />no API key
      </button>
    {/if}
    {#if store.app?.mock}
      <span class="ws-chip" title="The engine runs the deterministic mock provider; no API calls are made">
        <Icon name="flask" size={12} />mock provider
      </span>
    {/if}
    <span class="hl-conn" title={store.connected ? 'Engine connected' : 'Reconnecting to the engine'}>
      <span class="hl-dot" class:ok={store.connected} class:err={!store.connected && !store.loading}></span>
      {store.connected ? 'engine' : 'offline'}
    </span>
    <span class="hl-conn hl-runtime" title={runtimeTitle}>
      <Icon name={runtime === 'copilot' ? 'terminal' : 'bot'} size={12} />{runtime === 'copilot' ? 'Copilot' : 'PI'}
    </span>
    {#if store.runningCount > 0}
      <span class="hl-conn" title="Sessions running"><span class="hl-dot run"></span>{store.runningCount} running</span>
    {/if}
    {#if isDesktop()}
      <button type="button" class="ws-btn-small" onclick={openBrowser}
        title="Open in browser" aria-label="Open in browser">
        <Icon name="globe" size={15} />Open in browser
      </button>
    {/if}
    <button type="button" class="ws-btn-small" class:on={store.tab === 'configure'} onclick={() => go('configure')}
      title="Configure skills, agents and MCP servers">
      <Icon name="wrench" size={15} />Customize
    </button>
    <button type="button" class="ws-btn-small" class:on={store.tab === 'settings'} onclick={() => go('settings')}
      title="Settings">
      <Icon name="settings" size={15} />Settings
    </button>
  </div>
</header>
