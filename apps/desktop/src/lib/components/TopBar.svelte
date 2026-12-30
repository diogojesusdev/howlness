<script lang="ts">
import { keyHint } from '../platform';
import Tab from '../ui/Tab.svelte';
import Button from '../ui/Button.svelte';
import { store } from '../store.svelte';
import { costs } from '../costs/costs.svelte';
import Icon from './Icon.svelte';
import type { BackendId } from '@howlness/protocol';
import { settingsHealth, settingsHealthTip, worstSeverity } from '../settingsHealth';
import { feedback } from '../feedback.svelte';
import { overlays } from '../overlays.svelte';
import { help } from '../help.svelte';
import MenuButton from '../ui/MenuButton.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import CommandPalette from './CommandPalette.svelte';
import NeedsYou from './NeedsYou.svelte';
import ShortcutsDialog from './ShortcutsDialog.svelte';
import { releases } from '../releases.svelte';
import FeedbackDialog from './FeedbackDialog.svelte';
import ReleaseNotesDialog from './ReleaseNotesDialog.svelte';
import { activeQuotaMeter } from '../copilotQuota';
import { todaySpendView } from '../todaySpend';

/** Readiness is backend-specific: the backend's own API key, or a working Copilot CLI. */
const backend = $derived(store.app?.backend ?? store.app?.settings.backend ?? 'copilot');
const copilot = $derived(store.app?.copilot ?? null);
const runtimeName = (id: string) => (id === 'copilot' ? 'Copilot' : 'PI');
const runtimeDetail = (id: BackendId) => (id === 'copilot'
  ? 'the GitHub Copilot CLI'
  : `the PI agent loop (${id === 'deepseek' ? 'DeepSeek' : 'OpenRouter'})`);
const runtimeTitle = $derived(`New sessions run on ${runtimeDetail(backend)}`);
const keyBackend = $derived(backend === 'deepseek' ? 'DeepSeek' : 'OpenRouter');
const issues = $derived(settingsHealth(store.app, store.hosts));
const settingsSeverity = $derived(worstSeverity(issues));
const settingsTip = $derived(issues.length ? settingsHealthTip(issues) : 'Models, skills, servers, permissions and this app');
$effect(() => {
  void store.loadHosts();
  const refresh = () => void store.loadHosts();
  window.addEventListener('focus', refresh);
  return () => window.removeEventListener('focus', refresh);
});
// A source checkout's own version is only its package.json placeholder: show the latest published release instead.
$effect(() => {
  if (store.app?.devBuild) void releases.ensureLatest();
});
// The burn rate falls as the day goes on even when no more spend arrives, so refresh its window once a minute.
let now = $state(new Date());
$effect(() => {
  const timer = setInterval(() => (now = new Date()), 60_000);
  return () => clearInterval(timer);
});
const keyReady = $derived(backend === 'deepseek' ? !!store.app?.deepseek : !!store.app?.openrouter);
const keyProblem = $derived(backend === 'deepseek' ? store.app?.deepseekKeyProblem ?? null : store.app?.openrouterKeyProblem ?? null);
const copilotReady = $derived(!!copilot?.installed && !!copilot?.signedIn);
/** The Copilot account's monthly quota, only while Copilot is the active backend: the engine has a figure only while the Copilot CLI is signed in. */
const quota = $derived(activeQuotaMeter(backend, store.app?.copilotQuota));
/** Today's spend and average hourly rate for the active backend only, with the exact figures in its tooltip. */
const todaySpend = $derived(todaySpendView(backend, store.app?.todaySpendByBackend, now));
const copilotWarning = $derived(!copilot?.installed
  ? 'The GitHub Copilot CLI was not found on this machine. Finish the setup in Settings.'
  : copilot.signedIn ? '' : 'The GitHub Copilot CLI is not signed in. Finish the setup in Settings.');
</script>

<header class="hl-top">
  <div class="hl-top-row">
    <div class="hl-brand">
      <span class="hl-logo" aria-hidden="true">◇</span>
      <span class="hl-brand-name">
        <span>howlness</span>
        <span class="hl-runtime-line">
          <span class="hl-conn hl-runtime" data-tip={runtimeTitle}>
            <Icon name={backend === 'copilot' ? 'terminal' : 'bot'} size={12} />{runtimeName(backend)}{#if backend !== 'copilot'}<span class="hl-runtime-gate">({backend})</span>{/if}
          </span>
          <!-- The Copilot plan's share used, only while Copilot is the active backend: exact figures are in its tooltip. -->
          {#if quota}
            <span class={`hl-conn hl-quota ${quota.tone}`} data-tip={quota.title} role="img" aria-label={quota.title}><span>({quota.percent}%<span class="hl-top-word">&nbsp;used</span>)</span></span>
          {/if}
          {#if todaySpend}
            <button type="button" class="hl-today-spend" class:on={store.tab === 'cost'} data-tip={`${todaySpend.title}\nClick for the Cost page`} aria-label={`${todaySpend.ariaLabel} Open the Cost page`}
              onclick={() => costs.open()}>{todaySpend.today}<span class="hl-top-word hl-top-rate">&nbsp;· {todaySpend.rate}</span></button>
          {:else}
            <button type="button" class="hl-today-spend" class:on={store.tab === 'cost'} data-tip="Nothing spent today. Click for the Cost page" onclick={() => costs.open()}>Cost</button>
          {/if}
        </span>
      </span>
    </div>
    <nav class="hl-tabs" aria-label="Sections">
      <Tab variant="top" selected={store.tab === 'workspace'} onclick={() => (store.tab = 'workspace')}>
        <Icon name="panels-top-left" size={15} />Workspace
      </Tab>
      <Tab variant="top" selected={store.tab === 'reviews'} onclick={() => (store.tab = 'reviews')} title="Pull request reviews (beta)">
        <Icon name="git-pull-request" size={15} />PR reviews
      </Tab>
    </nav>
    <div class="hl-top-right">
      {#if backend === 'copilot'}
        {#if !copilotReady}
          <Button size="sm" class="hl-top-warn" icon="triangle-alert" title={copilotWarning} onclick={() => store.openSettingsTab('models')}>Copilot CLI not ready</Button>
        {/if}
      {:else if store.app && !keyReady && !store.app.mock}
        <Button size="sm" class="hl-top-warn" icon="triangle-alert" title={keyProblem?.text ?? `Add a ${keyBackend} key in Settings`} onclick={() => store.openSettingsTab('models')}>
          {keyProblem ? `Key is not ${keyBackend}'s` : 'No API key'}
        </Button>
      {/if}
      {#if store.app?.mock}
        <span class="hl-conn" data-tip="The engine runs the deterministic mock provider; no API calls are made"><Icon name="flask" size={12} /><span class="hl-top-word">Mock provider</span></span>
      {/if}
      {#if !store.connected && !store.loading}
        <span class="hl-conn hl-engine-warn" role="status" data-tip="The engine is not reachable. howlness keeps trying to reconnect."><Icon name="triangle-alert" size={12} />Engine offline</span>
      {/if}
      {#if store.runningCount > 0}
        <span class="hl-conn" data-tip="Sessions working now"><span class="hl-dot run"></span>{store.runningCount} running</span>
      {/if}
      <Button quiet icon="search" onclick={() => (overlays.search = true)} title="Sessions, workspaces, settings and actions"><span class="hl-top-word">Search</span> <kbd class="hl-key">{keyHint('Ctrl P')}</kbd></Button>
      <NeedsYou />
      <Button quiet icon="settings" class={store.tab === 'settings' ? 'on' : ''} onclick={() => (issues.length ? store.openSettingsTab('models') : (store.tab = 'settings'))} title={settingsTip} immediate>
        <span class="hl-top-word">Settings</span>{#if settingsSeverity}<span class={`hl-health-mark ${settingsSeverity}`} aria-hidden="true"><Icon name={settingsSeverity === 'error' ? 'triangle-alert' : 'circle-alert'} size={12} /></span>{/if}
      </Button>
      <Button quiet icon="megaphone" onclick={() => feedback.show()} title="Opens an issue in howlness's GitHub repository"><span class="hl-top-word">Provide feedback</span></Button>
      <MenuButton icon="circle-help" label="Help">
        <MenuItem onclick={() => (overlays.shortcuts = true)}><Icon name="keyboard" size={14} />Keyboard shortcuts<span class="grow"></span><kbd class="hl-key">?</kbd></MenuItem>
        <MenuItem onclick={() => help.showAll()} title="The short explanations you closed come back on their pages"><Icon name="info" size={14} />Show the introductions again</MenuItem>
        <MenuItem onclick={() => void releases.openNotes()}><Icon name="file-text" size={14} />Release notes{#if releases.version}<span class="grow"></span><span class="hl-version">v{releases.version}</span>{/if}</MenuItem>
      </MenuButton>
    </div>
  </div>
</header>
<FeedbackDialog />
{#if releases.open}<ReleaseNotesDialog />{/if}
{#if overlays.search}<CommandPalette />{/if}
{#if overlays.shortcuts}<ShortcutsDialog />{/if}
