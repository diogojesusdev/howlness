<script lang="ts">
import Tab from '../ui/Tab.svelte';
import Button from '../ui/Button.svelte';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';

/** Readiness is backend-specific: the backend's own API key, or a working Copilot CLI. */
const backend = $derived(store.app?.backend ?? store.app?.settings.backend ?? 'copilot');
const copilot = $derived(store.app?.copilot ?? null);
/** The backend new sessions get; an open session may still run on the one it started on. */
const sessionRuntime = $derived(store.activeSession?.backend ?? backend);
const runtimeName = (id: string) => (id === 'copilot' ? 'Copilot' : 'PI');
const runtimeTitle = $derived(`New sessions run on ${backend === 'copilot'
  ? 'the GitHub Copilot CLI'
  : backend === 'deepseek' ? 'the PI agent loop (DeepSeek)' : 'the PI agent loop (OpenRouter)'}`);
const keyReady = $derived(backend === 'deepseek' ? !!store.app?.deepseek : !!store.app?.openrouter);
const keyProblem = $derived(backend === 'deepseek' ? store.app?.deepseekKeyProblem ?? null : store.app?.openrouterKeyProblem ?? null);
const keyBackend = $derived(backend === 'deepseek' ? 'DeepSeek' : 'OpenRouter');
const copilotReady = $derived(!!copilot?.installed && !!copilot?.signedIn);
const copilotWarning = $derived.by(() => {
  if (!copilot || !copilot.installed) return 'The GitHub Copilot CLI was not found on this machine. Finish the setup in Settings.';
  if (!copilot.signedIn) return 'The GitHub Copilot CLI is not signed in. Finish the setup in Settings.';
  return '';
});

function go(tab: 'workspace' | 'reviews' | 'configure' | 'settings') {
  store.tab = tab;
}

</script>

<header class="hl-top">
  <div class="hl-brand">
    <span class="hl-logo" aria-hidden="true">◇</span>
    <span>howlness</span>
    {#if store.app?.version}<span class="hl-version" title="howlness version">v{store.app.version}</span>{/if}
  </div>
  <nav class="hl-tabs" aria-label="Sections">
    <Tab variant="top" selected={store.tab === 'workspace'} onclick={() => go('workspace')}>
      <Icon name="panels-top-left" size={15} />
      Workspace
      {#if store.waitingCount > 0}<span class="ws-tab-badge warn" title="Questions or approvals for you">{store.waitingCount}</span>{/if}
    </Tab>
    <Tab variant="top" selected={store.tab === 'reviews'} onclick={() => go('reviews')} title="Pull request reviews">
      <Icon name="git-pull-request" size={15} />
      PR Reviews (BETA)
    </Tab>
  </nav>
  <div class="hl-top-right">
    {#if backend === 'copilot'}
      {#if !copilotReady}
        <button type="button" class="ws-chip warn" title={copilotWarning} onclick={() => go('settings')}>
          <Icon name="terminal" size={12} />Copilot CLI not ready
        </button>
      {/if}
    {:else if store.app && !keyReady && !store.app.mock}
      <button type="button" class="ws-chip warn" title={keyProblem?.text ?? `Add a ${keyBackend} key in Settings`} onclick={() => go('settings')}>
        <Icon name="key-round" size={12} />{keyProblem ? `key is not ${keyBackend}'s` : 'no API key'}
      </button>
    {/if}
    {#if store.app?.mock}
      <span class="ws-chip" title="The engine runs the deterministic mock provider; no API calls are made">
        <Icon name="flask" size={12} />mock provider
      </span>
    {/if}
    {#if !store.connected && !store.loading}
      <span class="ws-chip warn hl-engine-warn" role="status" title="The engine is not reachable. howlness keeps trying to reconnect.">
        <Icon name="triangle-alert" size={12} />Engine offline
      </span>
    {/if}
    <span class="hl-conn hl-runtime" title={runtimeTitle}>
      <Icon name={backend === 'copilot' ? 'terminal' : 'bot'} size={12} />{runtimeName(backend)}
    </span>
    {#if store.tab === 'workspace' && store.activeSession && sessionRuntime !== backend}
      <span class="hl-conn hl-runtime" title="The open session keeps the backend it started on">
        <Icon name={sessionRuntime === 'copilot' ? 'terminal' : 'bot'} size={12} />this session: {runtimeName(sessionRuntime)}
      </span>
    {/if}
    {#if store.runningCount > 0}
      <span class="hl-conn" title="Sessions running"><span class="hl-dot run"></span>{store.runningCount} running</span>
    {/if}
    <Button quiet class={` ${store.tab === 'configure' ? 'on' : ''}`} onclick={() => go('configure')} title="Manage capabilities: skills, personas, MCP servers and agentic hooks">
      <Icon name="wrench" size={15} />Capabilities
    </Button>
    <Button quiet class={` ${store.tab === 'settings' ? 'on' : ''}`} onclick={() => go('settings')} title="Settings">
      <Icon name="settings" size={15} />Settings
    </Button>
  </div>
</header>
