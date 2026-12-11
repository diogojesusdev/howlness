<script lang="ts">
import { untrack } from 'svelte';
import { api } from '../api';
import { desktop } from '../boot';
import { fmtUsd, shortModel } from '../format';
import { githubNames } from '../githubNames.svelte';
import { checkOpenRouterKey } from '../keyShape';
import { store } from '../store.svelte';
import { getViewPreference, setViewPreference, type ViewPreference } from '../shell';
import Icon from './Icon.svelte';
import SearchSelect from './SearchSelect.svelte';
import Spinner from './Spinner.svelte';

let key = $state('');
let keyBusy = $state(false);
let saving = $state<string | null>(null);
let hosts = $state<{ hosts: string[]; available: { gh: boolean; hosts: string[] } } | null>(null);
let viewPreference = $state<ViewPreference | null>(null);

const settings = $derived(store.app?.settings ?? null);
const backend = $derived(settings?.backend ?? 'openrouter');
const copilot = $derived(store.app?.copilot ?? null);
/** "account · host" for the signed-in CLI, e.g. "Diogo-Jesus · bmw.ghe.com". */
const copilotAccount = $derived([copilot?.account ? githubNames.label(copilot.host, copilot.account) : null, copilot?.host].filter(Boolean).join(' · '));
$effect(() => {
  const host = copilot?.host;
  const account = copilot?.account;
  untrack(() => githubNames.load(host, [account]));
});
/** One line fit for the OpenRouter view, where the Copilot block is collapsed. */
const copilotSummary = $derived.by(() => {
  if (!copilot) return '';
  const version = copilot.installed ? `copilot ${copilot.version ?? ''}`.trim() : 'not installed';
  const account = copilot.signedIn ? (copilotAccount || 'signed in') : copilot.installed ? 'not signed in' : '';
  return [version, account].filter(Boolean).join(' · ');
});
const presetList = $derived(store.presets.filter((preset) => !preset.hidden));
const modelOptions = $derived([
  { value: '', label: 'Automatic (best available)' },
  ...store.models.map((model) => ({
    value: `${model.provider}/${model.id}`,
    label: model.name,
    hint: model.contextWindow ? `${Math.round(model.contextWindow / 1000)}k` : undefined,
    keywords: `${model.provider}/${model.id}`,
  })),
]);
const presetOptions = $derived(presetList.map((preset) => ({
  value: preset.id,
  label: preset.name,
  keywords: preset.description,
})));
const modes = [
  { id: 'safe', label: 'Safe', note: 'Reads and edits run; shell and unknown tools ask', icon: 'shield-check' as const },
  { id: 'ask', label: 'Ask', note: 'Every tool asks first', icon: 'message-circle-question' as const },
  { id: 'all', label: 'Allow all', note: 'Nothing asks except the deny list', icon: 'shield-alert' as const },
];
const backendOptions = [
  { id: 'openrouter' as const, label: 'OpenRouter', icon: 'key-round' as const, note: 'PI SDK, billed in USD.' },
  { id: 'copilot' as const, label: 'GitHub Copilot CLI', icon: 'terminal' as const, note: 'Uses the Copilot CLI installed and signed in on this machine.' },
];

$effect(() => {
  void loadHosts();
  void loadViewPreference();
  window.addEventListener('focus', loadViewPreference);
  window.addEventListener('howlness:view-changed', loadViewPreference);
  return () => {
    window.removeEventListener('focus', loadViewPreference);
    window.removeEventListener('howlness:view-changed', loadViewPreference);
  };
});

async function loadViewPreference() {
  try {
    viewPreference = await getViewPreference();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function chooseView(view: ViewPreference) {
  saving = 'view';
  try {
    await setViewPreference(view);
    viewPreference = view;
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    saving = null;
  }
}

async function loadHosts() {
  try {
    hosts = await api.get('/api/hosts');
  } catch {
    hosts = null;
  }
}

async function saveKey() {
  if (!key.trim()) return;
  // A key that cannot be an OpenRouter key is refused before anything is stored; the field keeps
  // what was typed so it can be fixed or cleared.
  const shape = checkOpenRouterKey(key);
  if (!shape.ok) {
    store.toast('error', shape.reason);
    return;
  }
  keyBusy = true;
  try {
    // The desktop shell keeps it, encrypted by the OS, for the next launch.
    try {
      await desktop()?.setApiKey(shape.key);
    } catch {
      // the engine still gets it for this run
    }
    await store.saveSettings({ openrouterKey: shape.key } as never);
    key = '';
    await store.refreshState();
    store.toast('info', 'Key accepted. Models reloaded.');
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    keyBusy = false;
  }
}

async function patch(patchValue: Record<string, unknown>, label: string) {
  saving = label;
  try {
    await store.saveSettings(patchValue as never);
    await store.refreshState();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    saving = null;
  }
}

async function refreshHosts() {
  await loadHosts();
  await patch({ hosts: hosts?.hosts ?? [] }, 'hosts');
}

/**
 * A backend switch is not a restart: the Copilot host initialises on its own.
 * Probing right after the switch means the status block and the top bar are
 * accurate without needing the user to press "Check again".
 */
async function chooseBackend(id: 'openrouter' | 'copilot'): Promise<void> {
  await patch({ backend: id }, 'backend');
  if (id === 'copilot') await store.checkCopilot();
}

const policy = $derived(settings?.approvalPolicy ?? { mode: 'safe', denyPatterns: [], alwaysAllow: [] });
</script>

<div class="hl-scroll" style="padding:12px;display:grid;gap:14px;max-width:980px;margin:0 auto">
  <header class="hl-row" style="justify-content:space-between">
    <h2>Settings</h2>
    <span class="hl-row hl-settings-meta">
      {#if saving || keyBusy}
        <span class="hl-saving" role="status"><Spinner size={11} /> saving…</span>
      {/if}
      <span class="ws-faint small">{store.app?.version} · node {store.app?.node} · {store.app?.dataDir}</span>
    </span>
  </header>

  {#if viewPreference}
    <section class="ws-group" aria-label="Open howlness in">
      <header class="ws-group-head"><span class="ws-group-name"><Icon name="panels-top-left" size={14} /> Open howlness in</span></header>
      <div class="hl-row" role="radiogroup" aria-label="Open howlness in">
        <button type="button" role="radio" aria-checked={viewPreference === 'desktop'} class="ws-btn-small"
          class:on={viewPreference === 'desktop'} disabled={saving === 'view'} onclick={() => void chooseView('desktop')}>
          <Icon name="panels-top-left" size={13} />Desktop
        </button>
        <button type="button" role="radio" aria-checked={viewPreference === 'browser'} class="ws-btn-small"
          class:on={viewPreference === 'browser'} disabled={saving === 'view'} onclick={() => void chooseView('browser')}>
          <Icon name="globe" size={13} />Browser
        </button>
      </div>
      <small class="ws-faint">Switches now and is remembered next time. The engine keeps running in the background.</small>
    </section>
  {/if}

  <section class="ws-group" aria-label="Agent backend">
    <header class="ws-group-head"><span class="ws-group-name"><Icon name="bot" size={14} /> Agent backend</span>
      <span class="ws-count">{backend === 'copilot' ? 'copilot cli' : 'openrouter'}</span>
    </header>
    <div class="hl-row" role="radiogroup" aria-label="Agent backend">
      {#each backendOptions as option (option.id)}
        <button type="button" role="radio" aria-checked={backend === option.id} class="ws-btn-small" class:on={backend === option.id}
          class:is-busy={saving === 'backend'} title={option.note} onclick={() => void chooseBackend(option.id)}>
          {#if saving === 'backend'}<Spinner size={11} />{:else}<Icon name={option.icon} size={13} />{/if}
          {option.label}
        </button>
      {/each}
    </div>
    <small class="ws-faint">{backendOptions.find((option) => option.id === backend)?.note} New sessions use this backend; existing sessions keep the one they started on.</small>

    {#if backend === 'copilot'}
      <div class="copilot-status">
        <div class="copilot-status-head">
          <span>Copilot CLI</span>
          <button type="button" class="ws-btn-small" class:is-busy={store.copilotBusy} disabled={store.copilotBusy} onclick={() => store.checkCopilot()}>
            {#if store.copilotBusy}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={13} />{/if}
            Check again
          </button>
        </div>
        {#if !copilot}
          <small class="ws-faint">Not checked yet.</small>
        {:else}
          <div class="hl-chips">
            {#if copilot.installed}
              <span class="hl-chip ok" title={copilot.path ?? undefined}><Icon name="check" size={11} />copilot {copilot.version ?? '(version unknown)'}</span>
            {:else}
              <span class="hl-chip warn"><Icon name="circle-alert" size={11} />not installed</span>
            {/if}
            {#if copilot.signedIn}
              <span class="hl-chip ok"><Icon name="circle-check" size={11} />{copilotAccount || 'signed in'}</span>
            {:else if copilot.installed}
              <span class="hl-chip warn"><Icon name="circle-alert" size={11} />not signed in</span>
            {/if}
          </div>
          {#if copilot.path}
            <small class="ws-faint" title={copilot.path}>path: {copilot.path}</small>
          {/if}
          {#if !copilot.installed}
            <small class="ws-faint">Install the GitHub Copilot CLI, then check again (or point howlness at the binary below).</small>
          {:else if !copilot.signedIn}
            <small class="ws-faint">Not signed in — run <code>copilot login</code> in a terminal, then check again. howlness never sees the token.</small>
          {/if}
          {#if copilot.installed && !copilot.questions}
            <small class="ws-faint">This CLI version asks questions as chat text (structured question cards need Copilot CLI 1.0.115+).</small>
          {/if}
          {#if copilot.error}<small class="copilot-error">{copilot.error}</small>{/if}
        {/if}
        <label class="hl-field">
          <span>CLI path</span>
          <input value={settings?.copilot?.path ?? ''} placeholder={copilot?.path ?? 'copilot (found on PATH)'} autocomplete="off" spellcheck="false"
            onchange={(event) => patch({ copilot: { ...(settings?.copilot ?? {}), path: event.currentTarget.value.trim() || null } }, 'copilot')} />
          <small class="ws-faint">Only needed when the desktop app cannot find <code>copilot</code> on PATH.</small>
        </label>
      </div>
    {:else if copilot}
      <small class="ws-faint">GitHub Copilot CLI: {copilotSummary}</small>
    {/if}
  </section>

  <section class="ws-group" aria-label="OpenRouter">
    <header class="ws-group-head"><span class="ws-group-name"><Icon name="key-round" size={14} /> OpenRouter</span>
      <span class="ws-count">{store.app?.mock ? 'mock provider' : store.app?.openrouter ? `key configured${store.app.openrouterKeyHint ? ` · ${store.app.openrouterKeyHint}` : ''}` : 'no key'}</span>
    </header>
    <div class="hl-field">
      <span>API key</span>
      <div class="hl-row">
        <input type="password" bind:value={key} placeholder="sk-or-v1-…" autocomplete="off" spellcheck="false" />
        <button type="button" class="ws-btn-send" class:is-busy={keyBusy} disabled={keyBusy || !key.trim()} onclick={saveKey}>
          {#if keyBusy}<Spinner size={13} />{:else}<Icon name="check" size={14} />{/if}
          {keyBusy ? 'Saving…' : 'Save key'}
        </button>
      </div>
      <small class="ws-faint">The desktop app keeps this in Windows Credential Manager and hands it to the engine at launch. It is never written to a config file.</small>
    </div>
  </section>

  <section class="ws-group" aria-label="Defaults">
    <header class="ws-group-head"><span class="ws-group-name"><Icon name="sliders" size={14} /> Defaults for new sessions</span></header>
    <div class="hl-row" style="align-items:flex-start;gap:12px;flex-wrap:wrap">
      <div class="hl-field" style="min-width:280px">
        <span>Model</span>
        <SearchSelect
          options={modelOptions}
          value={settings?.defaultModel ?? ''}
          placeholder="Automatic (best available)"
          searchPlaceholder="Filter models…"
          ariaLabel="Default model"
          onchange={(next) => patch({ defaultModel: next || null }, 'defaultModel')} />
      </div>
      <label class="hl-field" style="min-width:160px">
        <span>Effort</span>
        <select value={settings?.defaultThinking ?? 'medium'} onchange={(event) => patch({ defaultThinking: event.currentTarget.value }, 'thinking')}>
          {#each ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as level (level)}<option value={level}>{level}</option>{/each}
        </select>
      </label>
      <div class="hl-field" style="min-width:200px">
        <span>Agent preset</span>
        <SearchSelect
          options={presetOptions}
          value={settings?.defaultPresetId ?? 'default'}
          placeholder="Default"
          searchPlaceholder="Filter presets…"
          ariaLabel="Default agent preset"
          onchange={(next) => patch({ defaultPresetId: next }, 'preset')} />
      </div>
    </div>
    {#if store.app?.settings.defaultModel}
      <small class="ws-faint">Current default: {shortModel(store.app.settings.defaultModel)}</small>
    {/if}
  </section>

  <section class="ws-group" aria-label="Approvals">
    <header class="ws-group-head"><span class="ws-group-name"><Icon name="shield-check" size={14} /> Tool permissions</span><span class="ws-count">{policy.mode}</span></header>
    <div class="hl-row" role="radiogroup" aria-label="Approval mode">
      {#each modes as mode (mode.id)}
        <button type="button" role="radio" aria-checked={policy.mode === mode.id} class="ws-btn-small" class:on={policy.mode === mode.id}
          class:is-busy={saving === 'mode'} title={mode.note} onclick={() => patch({ approvalPolicy: { ...policy, mode: mode.id } }, 'mode')}>
          {#if saving === 'mode'}<Spinner size={11} />{:else}<Icon name={mode.icon} size={13} />{/if}
          {mode.label}
        </button>
      {/each}
    </div>
    <label class="hl-field">
      <span>Always denied (one pattern per line, * wildcard)</span>
      <textarea value={(policy.denyPatterns ?? []).join('\n')}
        onchange={(event) => patch({ approvalPolicy: { ...policy, denyPatterns: event.currentTarget.value.split('\n').map((line) => line.trim()).filter(Boolean) } }, 'deny')}></textarea>
    </label>
    <label class="hl-field">
      <span>Always allowed tools (comma separated)</span>
      <input value={(policy.alwaysAllow ?? []).join(', ')}
        onchange={(event) => patch({ approvalPolicy: { ...policy, alwaysAllow: event.currentTarget.value.split(',').map((name) => name.trim()).filter(Boolean) } }, 'allow')} />
    </label>
  </section>

  <section class="ws-group" aria-label="Jira">
    <header class="ws-group-head"><span class="ws-group-name"><Icon name="ticket" size={14} /> Jira</span></header>
    <label class="hl-field">
      <span>Jira address (makes issue keys in answers clickable)</span>
      <input
        placeholder="https://jira.example.com"
        value={settings?.jiraBaseUrl ?? ''}
        onchange={(event) => {
          const raw = event.currentTarget.value.trim().replace(/\/+$/, '');
          void patch({ jiraBaseUrl: raw ? (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) : null }, 'jira');
        }} />
    </label>
  </section>

  <section class="ws-group" aria-label="Hosts">
    <header class="ws-group-head"><span class="ws-group-name"><Icon name="globe" size={14} /> GitHub hosts</span>
      <span class="ws-count">{hosts?.available.gh ? 'gh available' : 'gh not found'}</span>
      <button type="button" class="ws-btn-small" class:is-busy={saving === 'hosts'} disabled={saving === 'hosts'} onclick={refreshHosts}>
        {#if saving === 'hosts'}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={13} />{/if}
        Refresh
      </button>
    </header>
    <div class="hl-chips">
      {#each (hosts?.hosts ?? store.app?.settings.hosts ?? []) as host (host)}
        <span class="hl-chip info"><Icon name="globe" size={11} />{host}</span>
      {/each}
      {#if (hosts?.hosts ?? []).length === 0}
        <span class="ws-faint small">No hosts found. Sign in with <code>gh auth login</code>.</span>
      {/if}
    </div>
  </section>

  <section class="ws-group" aria-label="About">
    <header class="ws-group-head"><span class="ws-group-name"><Icon name="info" size={14} /> About</span></header>
    <div class="hl-chips">
      <span class="hl-chip"><Icon name="activity" size={11} />engine {store.app?.version}</span>
      <span class="hl-chip"><Icon name="cpu" size={11} />node {store.app?.node}</span>
      <span class="hl-chip"><Icon name="blocks" size={11} />PI SDK 1.8.0</span>
      {#if store.app?.openrouter}<span class="hl-chip ok"><Icon name="check" size={11} />OpenRouter ready</span>{:else}<span class="hl-chip warn"><Icon name="key-round" size={11} />no API key</span>{/if}
      <span class="hl-chip">total spend {fmtUsd((store.app?.sessions ?? []).reduce((sum, session) => sum + session.costUsd, 0))}</span>
    </div>
    <p class="ws-faint small"><Icon name="folder" size={12} /> Data folder: {store.app?.dataDir}</p>
  </section>
</div>

<style>
  .ws-btn-small.on { border-color: var(--primary); color: var(--accent); background: #2a2413; }
  section.ws-group { padding: 10px; }
  section.ws-group .ws-group-head { padding: 2px 0 4px; }
  .hl-settings-meta { justify-content: flex-end; gap: 10px; }
  .hl-saving { display: inline-flex; align-items: center; gap: 6px; font: 11px var(--mono); color: var(--warn); text-transform: uppercase; letter-spacing: .05em; }
  .copilot-status { display: grid; gap: 5px; padding-top: 2px; }
  .copilot-status-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .copilot-status-head > span { font: 11px var(--mono); text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
  .copilot-error { color: var(--error); }
</style>
