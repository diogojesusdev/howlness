<script lang="ts">
import Textarea from '../ui/Textarea.svelte';
import Field from '../ui/Field.svelte';
import Input from '../ui/Input.svelte';
import Chip from '../ui/Chip.svelte';
import Select from '../ui/Select.svelte';
import Card from '../ui/Card.svelte';
import Button from '../ui/Button.svelte';
import Tab from '../ui/Tab.svelte';
import { untrack } from 'svelte';
import { api } from '../api';
import { desktop } from '../boot';
import { fmtContext, fmtUsd, shortModel } from '../format';
import { githubNames } from '../githubNames.svelte';
import { checkDeepSeekKey, checkOpenRouterKey } from '../keyShape';
import { availableBackends } from '../backendChoice';
import { store } from '../store.svelte';
import { releases } from '../releases.svelte';
import { getViewPreference, openInBrowser, setViewPreference, type ViewPreference } from '../shell';
import Icon from './Icon.svelte';
import Lazy from './Lazy.svelte';
import { screens } from '../screens';
import GlobalStageSettings from '../openspec/GlobalStageSettings.svelte';
import OpenSpecSettingsTab from '../openspec/OpenSpecSettingsTab.svelte';
import { contextChoiceOptions, contextSelectFields, contextSelectValue } from '../openspec/stageContext';
import { backendDefaults, backendRunbookGenerator, updateBackendDefaults, updateBackendRunbookGenerator, type BackendId, type ContextTier, type ModelInfo } from '@howlness/protocol';
import { settingsTargetBackend } from '../settingsTarget';
import { settingsHealth, settingsHealthFor, settingsHealthTip, type SettingsIssue, type SettingsSeverity, type SettingsSubTab } from '../settingsHealth';
import SearchSelect from './SearchSelect.svelte';
import { allowedSummary, tickAllowed } from '../allowedModels';
import Spinner from './Spinner.svelte';

/** Setup (Agentic Backend, GitHub hosts, Jira) opens first so a new install sees what it needs to connect. */
// A button elsewhere can open the page on another tab: the K8s env gate opens Settings on OpenSpec (Optional stages).
let section = $state<'setup' | 'general' | 'openspec' | 'you'>(store.settingsSection);
type SetupTab = 'backend' | 'github' | 'jira';
let setupTab = $state<SetupTab>('backend');
const setupTabs: Array<{ id: SetupTab; label: string }> = [
  { id: 'backend', label: 'Agentic Backend' },
  { id: 'github', label: 'GitHub' },
  { id: 'jira', label: 'Jira' },
];
let key = $state('');
let keyBusy = $state(false);
let deepseekKey = $state('');
let deepseekKeyBusy = $state(false);
let saving = $state<string | null>(null);
/** The backend being saved right now: its radio button shows the busy spinner until the switch lands. */
let busyBackend = $state<BackendId | null>(null);
const hosts = $derived(store.hosts);
let viewPreference = $state<ViewPreference | null>(null);

/** Open this howlness in the default browser (desktop only; the top bar button moved here). */
async function openBrowser() {
  try {
    await openInBrowser();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

const settings = $derived(store.app?.settings ?? null);
const backend = $derived(settings?.backend ?? 'copilot');
const copilot = $derived(store.app?.copilot ?? null);
/** "account · host" for the signed-in CLI, e.g. "octocat · acme.ghe.com". */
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
  const account = copilot.signedIn ? (copilotAccount || 'signed in') : copilot.installed ? 'not ready (see Copilot settings)' : '';
  return [version, account].filter(Boolean).join(' · ');
});
/** The backend the Agentic Backend card's controls point at: clicking a radio saves it at once. */
const targetBackend = $derived<BackendId>(settingsTargetBackend({ saved: backend, copilotOnly: store.copilotOnly }));
const healthIssues = $derived(settingsHealth(store.app, store.hosts));
const healthFor = (section: 'setup' | 'general' | 'openspec' | 'you', subTab?: SettingsSubTab) => settingsHealthFor(healthIssues, { section, ...(subTab ? { subTab } : {}) });
const healthTip = (issues: SettingsIssue[]) => settingsHealthTip(issues);
const healthIcon = (severity: SettingsSeverity): 'triangle-alert' | 'circle-alert' => (severity === 'error' ? 'triangle-alert' : 'circle-alert');
const backendLabel = (id: string) => backendOptions.find((option) => option.id === id)?.label ?? id;
/** Why a backend's allowed-model list is empty: it has no catalogue until its own key (or Copilot sign-in) is there. */
function catalogueEmptyText(backend: BackendId): string {
  if (backend === 'copilot') return 'No Copilot models yet: check the CLI sign-in above.';
  if (backend === 'deepseek') {
    return store.app?.deepseekKeyProblem
      ? 'No model catalogue yet: replace the key above with a DeepSeek one.'
      : 'No model catalogue yet: add a DeepSeek key above.';
  }
  return store.app?.openrouterKeyProblem
    ? 'No model catalogue yet: replace the key above with an OpenRouter one.'
    : 'No model catalogue yet: add an OpenRouter key above.';
}

/**
 * Allowed models, inside the Agentic Backend card: a backend may only start or switch a session to a model ticked here,
 * and an empty list means every model of that backend is allowed. The list follows the backend being picked, so it is
 * always the one the user is about to use. The engine's /api/models returns only the allowed ones for the pickers;
 * this editor asks for the whole catalogue (?all=1), which nothing else does.
 */
let allModels = $state<Partial<Record<BackendId, ModelInfo[]>>>({});
let allowedFilter = $state('');
const catalogue = $derived(allModels[targetBackend] ?? []);
const allowedValues = $derived(settings?.allowedModels?.[targetBackend] ?? []);
/** The models the selects may offer for the backend being picked: its catalogue cut to its allowed list. */
const targetCatalogue = $derived(allModels[targetBackend]?.length ? allModels[targetBackend]! : (targetBackend === backend ? store.models : []));
const targetModels = $derived(allowedValues.length ? targetCatalogue.filter((model) => allowedValues.includes(`${model.provider}/${model.id}`)) : targetCatalogue);
const allowedIsAll = $derived(allowedValues.length === 0);
const allowedShown = $derived.by(() => {
  const needle = allowedFilter.trim().toLowerCase();
  const rows = catalogue.map((model) => ({ ref: `${model.provider}/${model.id}`, model }));
  return needle ? rows.filter((row) => `${row.model.name} ${row.ref}`.toLowerCase().includes(needle)) : rows;
});
const catalogueRefs = $derived(catalogue.map((model) => `${model.provider}/${model.id}`));
const allowedCount = $derived(allowedSummary(allowedValues, catalogueRefs));

let catalogueLoading = $state<Partial<Record<BackendId, boolean>>>({});

/**
 * The full catalogue of one backend, for the editor only (the pickers get the allowed one from /api/models). The Copilot
 * CLI lists its models on first use, and answers empty until it has: ask again a couple of times instead of showing an
 * empty list for a backend that is signed in.
 */
async function loadCatalogue(backend: BackendId): Promise<void> {
  if (allModels[backend]?.length || catalogueLoading[backend]) return;
  catalogueLoading = { ...catalogueLoading, [backend]: true };
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 2000));
      const data = await api.get<{ models: ModelInfo[] }>(`/api/models?all=1&backend=${backend}`);
      if (data.models.length) {
        allModels = { ...allModels, [backend]: data.models };
        return;
      }
    }
  } catch {
    // the editor shows what it has; the next open retries
  } finally {
    catalogueLoading = { ...catalogueLoading, [backend]: false };
  }
}
/** The backend whose catalogue was last loaded: a pick of the other one drops the filter, which was about another list. */
let catalogueBackend: BackendId | null = null;
$effect(() => {
  const target = targetBackend;
  // A saved key (or leaving fake mode) flips readiness: read it here so the catalogue is asked for again instead of
  // staying empty until the view is reopened.
  void (target === 'deepseek' ? store.app?.deepseek : target === 'openrouter' ? store.app?.openrouter || store.app?.mock : true);
  untrack(() => {
    if (catalogueBackend !== target) {
      catalogueBackend = target;
      allowedFilter = '';
    }
    void loadCatalogue(target);
  });
});

/** Saves one backend's list, then reloads the catalogue every picker reads so the change applies at once. */
async function saveAllowed(backend: BackendId, next: string[]): Promise<void> {
  await patch({ allowedModels: { ...(settings?.allowedModels ?? {}), [backend]: next } }, 'allowedModels');
  await store.reloadCatalogs();
}

/**
 * One save at a time: a second tick waits for the first, so both read the list the engine really stored instead of
 * starting from the same one (two quick ticks would otherwise lose the first).
 */
let allowedQueue: Promise<void> = Promise.resolve();

function toggleAllowed(backend: BackendId, reference: string, box: HTMLInputElement | null): Promise<void> {
  allowedQueue = allowedQueue.then(async () => {
    const current = settings?.allowedModels?.[backend] ?? [];
    const tick = tickAllowed(current, catalogueRefs, reference);
    // An empty list means every model allowed, so the last tick has to stay: Allow all is how a backend opens again.
    // Nothing was stored, so the box the click emptied is put back by hand.
    if (tick.refused) {
      if (box) box.checked = true;
      store.toast('warn', 'Keep at least one model allowed here. Use Allow all to let every model of this backend through again.');
      return;
    }
    await saveAllowed(backend, tick.next);
  }).catch(() => undefined);
  return allowedQueue;
}

/** "Only this": the whole list becomes the one model, so a backend open to 300 models narrows in one click. */
function onlyAllowed(backend: BackendId, reference: string): Promise<void> {
  allowedQueue = allowedQueue.then(() => saveAllowed(backend, [reference])).catch(() => undefined);
  return allowedQueue;
}
const EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const isTargetCopilot = $derived(targetBackend === 'copilot');
const modelOptions = $derived([
  { value: '', label: 'Last used model' },
  ...targetModels.map((model) => ({
    value: `${model.provider}/${model.id}`,
    label: model.name,
    hint: model.contextWindow ? fmtContext(model.contextWindow) : undefined,
    keywords: `${model.provider}/${model.id}`,
  })),
]);
/** The picks of the backend being picked (not the saved one), read through the same protocol helper the engine uses. */
const targetDefaults = $derived(backendDefaults(settings, targetBackend));
const targetRunbook = $derived(backendRunbookGenerator(settings, targetBackend));
const contextValue = (choice: { contextTier?: ContextTier; contextLimit?: number | null } | undefined) => contextSelectValue(choice ?? {}, isTargetCopilot);
/** Context choices of the backend being picked, for the window of the model the setting is about (none: any). */
const contextOptions = (choice: { contextTier?: ContextTier; contextLimit?: number | null } | undefined, model: string | null | undefined, emptyLabel: string | null, current = contextValue(choice)) => contextChoiceOptions({
  copilot: isTargetCopilot,
  contextWindow: targetModels.find((item) => `${item.provider}/${item.id}` === model)?.contextWindow,
  current,
  emptyLabel,
});
/** The runbook generator starts on the Defaults for new sessions values; a pick of its own wins where one is saved. */
const runbookModel = $derived(targetRunbook.model || targetDefaults.model || '');
const runbookThinking = $derived(targetRunbook.thinking || targetDefaults.thinking || 'medium');
const runbookContext = $derived(contextValue(targetRunbook.context ?? {}) || contextValue(targetDefaults.context ?? {}));
/** A concrete pick list: "Last used model" is only a real choice while Defaults for new sessions names no model. */
const runbookModelOptions = $derived([
  ...(targetDefaults.model ? [] : [{ value: '', label: 'Last used model' }]),
  ...targetModels.map((model) => ({
    value: `${model.provider}/${model.id}`,
    label: model.name,
    hint: model.contextWindow ? fmtContext(model.contextWindow) : undefined,
    keywords: `${model.provider}/${model.id}`,
  })),
  ...(runbookModel && !targetModels.some((model) => `${model.provider}/${model.id}` === runbookModel) ? [{ value: runbookModel, label: runbookModel }] : []),
]);
/** The context size the generator starts on; "Last used" is only offered while the default context is last used too. */
const runbookContextOptions = $derived(contextOptions(targetRunbook.context ?? {}, runbookModel, runbookContext === '' ? 'Last used' : null, runbookContext));
const modes = [
  { id: 'safe', label: 'Safe', note: 'Reads and edits run; shell and unknown tools ask', icon: 'shield-check' as const },
  { id: 'ask', label: 'Ask', note: 'Every tool asks first', icon: 'message-circle-question' as const },
  { id: 'all', label: 'Allow all', note: 'Nothing asks except the deny list', icon: 'shield-alert' as const },
];
const ALL_BACKEND_OPTIONS = [
  { id: 'openrouter' as const, label: 'OpenRouter', icon: 'key-round' as const, note: 'PI SDK, billed by OpenRouter in USD.' },
  { id: 'deepseek' as const, label: 'DeepSeek', icon: 'key-round' as const, note: 'PI SDK, billed directly by DeepSeek in USD.' },
  { id: 'copilot' as const, label: 'GitHub Copilot CLI', icon: 'terminal' as const, note: 'Uses the Copilot CLI installed and signed in on this machine.' },
];
/** What this edition can pick: the Copilot-only install never offers a PI provider (OpenRouter or DeepSeek). */
const backendOptions = $derived(ALL_BACKEND_OPTIONS.filter((option) => availableBackends(store.copilotOnly).includes(option.id)));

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
  await store.loadHosts();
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

async function saveDeepseekKey() {
  if (!deepseekKey.trim()) return;
  // A key that cannot be a DeepSeek key is refused before anything is stored; the field keeps what was typed.
  const shape = checkDeepSeekKey(deepseekKey);
  if (!shape.ok) {
    store.toast('error', shape.reason);
    return;
  }
  deepseekKeyBusy = true;
  try {
    // The desktop shell keeps it, encrypted by the OS, for the next launch.
    try {
      await desktop()?.setDeepSeekKey(shape.key);
    } catch {
      // the engine still gets it for this run
    }
    await store.saveSettings({ deepseekKey: shape.key } as never);
    deepseekKey = '';
    await store.refreshState();
    store.toast('info', 'DeepSeek key accepted. Models reloaded.');
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    deepseekKeyBusy = false;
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
  await patch({ hosts: store.hosts?.hosts ?? [] }, 'hosts');
}

/**
 * A backend switch is not a restart: the Copilot host initialises on its own.
 * Probing right after the switch means the status block and the top bar are
 * accurate without needing the user to press "Check again".
 */
async function chooseBackend(id: BackendId): Promise<void> {
  if (id === backend || busyBackend) return;
  busyBackend = id;
  try {
    await patch({ backend: id }, 'backend');
    if (id === 'copilot') await store.checkCopilot();
  } finally {
    busyBackend = null;
  }
}

const policy = $derived(settings?.approvalPolicy ?? { mode: 'safe', denyPatterns: [], alwaysAllow: [] });
</script>

<div class="hl-scroll settings-page">
  <header class="hl-row settings-head">
    <h2>Settings</h2>
    <span class="hl-row hl-settings-meta">
      {#if saving || keyBusy}
        <span class="hl-saving" role="status"><Spinner size={11} /> saving…</span>
      {/if}
      <span class="ws-faint small">{releases.version || store.app?.version} · node {store.app?.node} · {store.app?.dataDir}</span>
    </span>
  </header>

  <div class="hl-row settings-tabs" role="tablist" aria-label="Settings sections">
    <Tab variant="top" selected={section === 'setup'} role="tab" aria-selected={section === 'setup'} onclick={() => (section = 'setup')}
      title={healthFor('setup') ? healthTip(healthFor('setup')!.issues) : undefined} immediate>
      <Icon name="bot" size={14} /> Setup
      {#if healthFor('setup')}<span class={`settings-health-mark ${healthFor('setup')!.severity}`} aria-hidden="true"><Icon name={healthIcon(healthFor('setup')!.severity)} size={12} /></span>{/if}
    </Tab>
    <Tab variant="top" selected={section === 'general'} role="tab" aria-selected={section === 'general'} onclick={() => (section = 'general')}>
      <Icon name="sliders" size={14} /> General
    </Tab>
    <Tab variant="top" selected={section === 'openspec'} role="tab" aria-selected={section === 'openspec'} onclick={() => (section = 'openspec')}>
      <Icon name="workflow" size={14} /> OpenSpec
    </Tab>
    <Tab variant="top" selected={section === 'you'} role="tab" aria-selected={section === 'you'} onclick={() => (section = 'you')}>
      <Icon name="sparkles" size={14} /> You
    </Tab>
  </div>

  {#if section === 'setup'}
  <div class="subtabs settings-subtabs" role="tablist" aria-label="Setup sections">
    {#each setupTabs as tab (tab.id)}
      {@const mark = healthFor('setup', tab.id)}
      <Tab variant="sub" role="tab" selected={setupTab === tab.id} aria-selected={setupTab === tab.id} onclick={() => (setupTab = tab.id)}
        title={mark ? healthTip(mark.issues) : undefined} immediate>
        {tab.label}
        {#if mark}<span class={`settings-health-mark ${mark.severity}`} aria-hidden="true"><Icon name={healthIcon(mark.severity)} size={11} /></span>{/if}
      </Tab>
    {/each}
  </div>
  {#if setupTab === 'backend'}
  <Card as="section" aria-label="Agentic Backend">
    {#snippet actions()}
<Chip variant="count">{store.copilotOnly ? 'copilot-only install' : backend === 'copilot' ? 'copilot cli' : backend === 'deepseek' ? 'deepseek' : 'openrouter'}</Chip>
{/snippet}
    {#if !store.copilotOnly}
    <div class="hl-row" role="radiogroup" aria-label="Agentic Backend">
      {#each backendOptions as option (option.id)}
        <Button class={` ${backend === option.id ? 'on' : ''}`} role="radio" aria-checked={backend === option.id} title={option.note}
          disabled={busyBackend !== null} onclick={() => void chooseBackend(option.id)}>
          {#if busyBackend === option.id}<Spinner size={13} />{:else}<Icon name={option.icon} size={13} />{/if}
          {option.label}
        </Button>
      {/each}
    </div>
    <small class="ws-faint">
      Backend: {backendLabel(backend)}{#if busyBackend} · switching to {backendLabel(busyBackend)}…{:else} · up to date{/if}.
      New sessions use this backend; a session already open keeps its own and can be moved from its menu.
    </small>
    {:else}
      <small class="ws-faint">This install runs sessions on the GitHub Copilot CLI only. To add OpenRouter or DeepSeek (PI), run <code>npx howlness --full</code>.</small>
    {/if}

    {#if !store.copilotOnly && targetBackend === 'openrouter'}
      <Field label="OpenRouter API key">
        <div class="hl-row" style="flex-wrap:nowrap">
          <span style="flex:1;min-width:0"><Input type="password" bind:value={key} placeholder="sk-or-v1-…" autocomplete="off" spellcheck="false" aria-label="OpenRouter API key" /></span>
          <Button variant="send" class={` ${keyBusy ? 'is-busy' : ''}`} disabled={keyBusy || !key.trim()} onclick={saveKey}>
            {#if keyBusy}<Spinner size={13} />{:else}<Icon name="check" size={14} />{/if}
            {keyBusy ? 'Saving…' : 'Save key'}
          </Button>
        </div>
        <div class="hl-chips">
          {#if store.app?.openrouterKeyProblem}
            <!-- A stored key that cannot be an OpenRouter key is never sent: this is the only place it is said. -->
            <Chip tone="warn" title={store.app.openrouterKeyProblem.text}>
              <Icon name="circle-alert" size={11} />The saved key is {store.app.openrouterKeyProblem.foreign?.what ?? 'not an OpenRouter key'}{#if store.app.openrouterKeyProblem.foreign}{' '}({store.app.openrouterKeyProblem.foreign.prefix}){/if} — replace it
            </Chip>
          {:else if store.app?.openrouter}
            <Chip tone="ok"><Icon name="circle-check" size={11} />Key saved — {store.app.openrouterKeyHint ?? 'sk-or-…'}</Chip>
          {:else}
            <Chip tone="warn"><Icon name="circle-alert" size={11} />No key yet</Chip>
          {/if}
          {#if store.app?.mock}
            <Chip tone="info" title="The dev engine runs the mock model; a key still exercises this path"><Icon name="flask" size={11} />mock provider</Chip>
          {/if}
        </div>
        <small class="ws-faint">The desktop app keeps this encrypted by the OS and hands it to the engine at launch. It is never written to a config file.</small>
      </Field>
    {/if}

    {#if !store.copilotOnly && targetBackend === 'deepseek'}
      <Field label="DeepSeek API key">
        <div class="hl-row" style="flex-wrap:nowrap">
          <span style="flex:1;min-width:0"><Input type="password" bind:value={deepseekKey} placeholder="sk-…" autocomplete="off" spellcheck="false" aria-label="DeepSeek API key" /></span>
          <Button variant="send" class={` ${deepseekKeyBusy ? 'is-busy' : ''}`} disabled={deepseekKeyBusy || !deepseekKey.trim()} onclick={saveDeepseekKey}>
            {#if deepseekKeyBusy}<Spinner size={13} />{:else}<Icon name="check" size={14} />{/if}
            {deepseekKeyBusy ? 'Saving…' : 'Save key'}
          </Button>
        </div>
        <div class="hl-chips">
          {#if store.app?.deepseekKeyProblem}
            <!-- A stored key that cannot be a DeepSeek key is never sent: this is the only place it is said. -->
            <Chip tone="warn" title={store.app.deepseekKeyProblem.text}>
              <Icon name="circle-alert" size={11} />The saved key is {store.app.deepseekKeyProblem.foreign?.what ?? 'not a DeepSeek key'}{#if store.app.deepseekKeyProblem.foreign}{' '}({store.app.deepseekKeyProblem.foreign.prefix}){/if} — replace it
            </Chip>
          {:else if store.app?.deepseek}
            <Chip tone="ok"><Icon name="circle-check" size={11} />Key saved — {store.app.deepseekKeyHint ?? 'sk-…'}</Chip>
          {:else}
            <Chip tone="warn"><Icon name="circle-alert" size={11} />No key yet</Chip>
          {/if}
        </div>
        <small class="ws-faint">The desktop app keeps this encrypted by the OS and hands it to the engine at launch. It is never written to a config file.</small>
      </Field>
    {/if}

    {#if backend === 'copilot'}
      <div class="copilot-status">
        <div class="copilot-status-head">
          <span class="sub-title"><Icon name="terminal" size={13} />Copilot CLI</span>
          <Button class={` ${store.copilotBusy ? 'is-busy' : ''}`} disabled={store.copilotBusy} onclick={() => store.checkCopilot()}>
            {#if store.copilotBusy}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={13} />{/if}
            Check again
          </Button>
        </div>
        {#if !copilot}
          <small class="ws-faint">Not checked yet.</small>
        {:else}
          <div class="hl-chips">
            {#if copilot.installed}
              {#if copilot.version}
                <Chip tone="ok" title={copilot.path ?? undefined}><Icon name="check" size={11} />copilot {copilot.version}</Chip>
              {:else}
                <Chip tone="warn" title={copilot.path ?? undefined}><Icon name="circle-alert" size={11} />found, version unknown</Chip>
              {/if}
            {:else}
              <Chip tone="warn"><Icon name="circle-alert" size={11} />not installed</Chip>
            {/if}
            {#if copilot.signedIn}
              <Chip tone="ok"><Icon name="circle-check" size={11} />{copilotAccount || 'signed in'}</Chip>
            {/if}
          </div>
          {#if copilot.path}
            <small class="ws-faint" title={copilot.path}>path: {copilot.path}</small>
          {/if}
          {#if copilot.installed && !copilot.questions}
            <small class="ws-faint">This CLI version asks questions as chat text (structured question cards need Copilot CLI 1.0.115+).</small>
          {/if}
          {#if copilot.error && copilot.error !== copilot.pathProblem}
            <div class="copilot-error" role="alert"><Icon name="circle-alert" size={13} /><span>{copilot.error}</span></div>
          {/if}
        {/if}
        <Field label="CLI path">
          <Input value={settings?.copilot?.path ?? ''} placeholder={copilot?.path ?? 'copilot (found on PATH)'} autocomplete="off" spellcheck="false" onchange={(event) => patch({ copilot: { ...(settings?.copilot ?? {}), path: event.currentTarget.value.trim() || null } }, 'copilot')} />
          <small class="ws-faint">Only needed when the desktop app cannot find <code>copilot</code> on PATH. Quotes are removed; a <code>…\npm\copilot</code> path uses its <code>.cmd</code>.</small>
          {#if copilot?.pathProblem}
            <div class="copilot-error" role="alert"><Icon name="circle-alert" size={13} /><span>{copilot.pathProblem}</span></div>
          {/if}
        </Field>
      </div>
    {:else if copilot}
      <small class="ws-faint">GitHub Copilot CLI: {copilotSummary}</small>
    {/if}

    <div class="backend-sub">
      <div class="sub-head">
        <span class="sub-title"><Icon name="list-checks" size={13} />Allowed models</span>
        {#if catalogue.length}<span class="small ws-faint" aria-live="polite">{allowedCount}</span>{/if}
        <div class="allowed-actions">
          {#if catalogue.length}<Input type="search" bind:value={allowedFilter} placeholder="Filter models…" aria-label="Filter the model list" style="width:180px" />{/if}
          {#if !allowedIsAll}<Button size="sm" title="Allow every model of this backend again" onclick={() => void saveAllowed(targetBackend, [])}>Allow all</Button>{/if}
        </div>
      </div>
      <small class="ws-faint">A session may only start or switch to a model ticked here; an empty list allows every model of {backendLabel(targetBackend)}.</small>
      <div class="allowed-list" role="group" aria-label="Models this backend may use">
        {#each allowedShown as row (row.ref)}
          <label class="allowed-row" data-tip={row.ref}>
            <!-- Named by the model, so the row's "Only this" button does not become part of what the box is called. -->
            <input type="checkbox" class="allowed-check" aria-label={row.model.name} checked={allowedIsAll || allowedValues.includes(row.ref)}
              onchange={(event) => void toggleAllowed(targetBackend, row.ref, event.currentTarget)} />
            <span class="allowed-name">{row.model.name}</span>
            {#if allowedIsAll || !allowedValues.includes(row.ref) || allowedValues.length > 1}
              <Button variant="ghost" size="sm" class="allowed-only" title={`Allow only ${row.model.name}`}
                onclick={(event) => { event.preventDefault(); void onlyAllowed(targetBackend, row.ref); }}>Only this</Button>
            {/if}
            <small class="allowed-meta ws-faint">{row.ref}{row.model.contextWindow ? ` · ${fmtContext(row.model.contextWindow)}` : ''}</small>
          </label>
        {:else}
          <span class="ws-faint small">{catalogueLoading[targetBackend]
            ? 'Reading the model list…'
            : allowedFilter.trim() ? `No model matches "${allowedFilter.trim()}".` : catalogueEmptyText(targetBackend)}</span>
        {/each}
      </div>
    </div>

    <!-- The model, effort and context choices of the backend above live in the same card as it: they only mean
         something for the backend picked there. Each is a subsection with a heading row and a rule above it, so the
         card reads as sections and not as cards inside a card. -->
    <section class="backend-sub" aria-label="Defaults for new sessions">
      <div class="sub-head"><span class="sub-title"><Icon name="sliders" size={13} />Defaults for new sessions</span></div>
      <div class="hl-row" style="align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div class="hl-field" style="min-width:280px">
          <span>Start on</span>
          <SearchSelect
            options={modelOptions}
            value={targetDefaults.model ?? ''}
            placeholder="Last used model"
            searchPlaceholder="Filter models…"
            ariaLabel="Model new sessions start on"
            onchange={(next) => patch({ defaults: updateBackendDefaults(settings, targetBackend, { model: next || null }) }, 'defaultModel')} />
        </div>
        <Field label="First-run effort" style="min-width:160px">
          <Select options={EFFORTS.map((level) => ({ value: level, label: level }))} value={targetDefaults.thinking ?? 'medium'} onchange={(next) => patch({ defaults: updateBackendDefaults(settings, targetBackend, { thinking: next }) }, 'thinking')} ariaLabel="Effort" />
        </Field>
        <Field label="Context" style="min-width:140px">
          <Select options={contextOptions(targetDefaults.context ?? {}, targetDefaults.model, 'Last used')} value={contextValue(targetDefaults.context ?? {})} onchange={(next) => patch({ defaults: updateBackendDefaults(settings, targetBackend, { context: contextSelectFields(next, isTargetCopilot) }) }, 'defaultContext')} ariaLabel="Context size new sessions start on" />
        </Field>
      </div>
      {#if targetDefaults.model}
        <small class="ws-faint">Always starting on: {shortModel(targetDefaults.model)}</small>
      {/if}
    </section>

    <section class="backend-sub" aria-label="Runbook generator">
      <div class="sub-head"><span class="sub-title"><Icon name="file-text" size={13} />Runbook generator</span></div>
      <p class="ws-faint small">A workspace's Run and an OpenSpec change's "Regenerate with AI" use this model, effort and context size; the Local env and K8s env stages follow OpenSpec stages below. Each select starts on the Defaults for new sessions value above.</p>
      <div class="hl-row" style="align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div class="hl-field" style="min-width:280px">
          <span>Model</span>
          <SearchSelect
            options={runbookModelOptions}
            value={runbookModel}
            placeholder="Last used model"
            searchPlaceholder="Filter models…"
            ariaLabel="Model of the runbook generator"
            onchange={(next) => patch({ runbookGenerators: updateBackendRunbookGenerator(settings, targetBackend, { model: next || null }) }, 'runbookGenerator')} />
        </div>
        <Field label="Effort" style="min-width:160px">
          <Select options={EFFORTS.map((level) => ({ value: level, label: level }))} value={runbookThinking} onchange={(next) => patch({ runbookGenerators: updateBackendRunbookGenerator(settings, targetBackend, { thinking: next }) }, 'runbookGenerator')} ariaLabel="Effort of the runbook generator" />
        </Field>
        <Field label="Context" style="min-width:140px">
          <Select options={runbookContextOptions} value={runbookContext} onchange={(next) => patch({ runbookGenerators: updateBackendRunbookGenerator(settings, targetBackend, { context: contextSelectFields(next, isTargetCopilot) }) }, 'runbookGenerator')} ariaLabel="Context size of the runbook generator" />
        </Field>
      </div>
    </section>

    <section class="backend-sub" aria-label="OpenSpec stages">
      <div class="sub-head"><span class="sub-title"><Icon name="workflow" size={13} />OpenSpec stages</span></div>
      <GlobalStageSettings backend={targetBackend} models={targetModels} />
    </section>
  </Card>
  {:else if setupTab === 'github'}
  <Card as="section" aria-label="GitHub hosts">
    <div class="hl-row setup-status-row">
      <span class="sub-title"><Icon name="terminal" size={13} />GitHub CLI</span>
      <span class="grow"></span>
      <Chip tone={hosts?.available.gh ? 'ok' : 'warn'}>
        <Icon name={hosts?.available.gh ? 'circle-check' : 'circle-alert'} size={11} />
        {hosts?.available.gh ? 'gh available' : 'gh not found'}
      </Chip>
      <Button size="sm" class={` ${saving === 'hosts' ? 'is-busy' : ''}`} disabled={saving === 'hosts'} onclick={refreshHosts}>
        {#if saving === 'hosts'}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={13} />{/if}
        Refresh
      </Button>
    </div>
    <section class="backend-sub" aria-label="Hosts">
      <div class="sub-head"><span class="sub-title"><Icon name="globe" size={13} />Hosts</span></div>
      <div class="hl-chips">
        {#each (hosts?.hosts ?? store.app?.settings.hosts ?? []) as host (host)}
          <Chip tone="info" class="host-chip" data-tip={host}>
            <Icon name="globe" size={11} />
            <span class="host-name">{host}</span>
          </Chip>
        {/each}
        {#if (hosts?.hosts ?? []).length === 0}
          <span class="ws-faint small">No hosts found. Sign in with <code>gh auth login</code>.</span>
        {/if}
      </div>
    </section>
  </Card>
  {:else}
  <Card as="section" aria-label="Jira defaults">
    <Field label="Jira address (makes issue keys in answers clickable)">
      <Input placeholder="https://jira.example.com" value={settings?.jiraBaseUrl ?? ''} onchange={(event) => {
          const raw = event.currentTarget.value.trim().replace(/\/+$/, '');
          void patch({ jiraBaseUrl: raw ? (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`) : null }, 'jira');
        }} />
    </Field>
  </Card>
  {/if}

  {:else if section === 'you'}
  <Lazy load={screens.userMemory} props={{}} />

  {:else if section === 'openspec'}
  <OpenSpecSettingsTab />

  {:else}
  {#if viewPreference}
    <Card as="section" aria-label="Open howlness in" icon="panels-top-left" title="Open howlness in">
      <div class="hl-row" role="radiogroup" aria-label="Open howlness in">
        <Button class={` ${viewPreference === 'desktop' ? 'on' : ''}`} role="radio" aria-checked={viewPreference === 'desktop'} disabled={saving === 'view'} onclick={() => void chooseView('desktop')}>
          <Icon name="panels-top-left" size={13} />Desktop
        </Button>
        <Button class={` ${viewPreference === 'browser' ? 'on' : ''}`} role="radio" aria-checked={viewPreference === 'browser'} disabled={saving === 'view'} onclick={() => void chooseView('browser')}>
          <Icon name="globe" size={13} />Browser
        </Button>
      </div>
      <small class="ws-faint">Switches now and is remembered next time. The engine keeps running in the background.</small>
      <div class="hl-row">
        <Button icon="globe" title="Open this howlness in your browser" onclick={() => void openBrowser()}>Open in browser</Button>
      </div>
    </Card>
  {/if}

  <Card as="section" aria-label="Approvals" icon="shield-check" title="Tool permissions">
    {#snippet actions()}
<Chip variant="count">{policy.mode}</Chip>
{/snippet}
    <div class="hl-row" role="radiogroup" aria-label="Approval mode">
      {#each modes as mode (mode.id)}
        <Button class={` ${policy.mode === mode.id ? 'on' : ''} ${saving === 'mode' ? 'is-busy' : ''}`} role="radio" aria-checked={policy.mode === mode.id} title={mode.note} onclick={() => patch({ approvalPolicy: { ...policy, mode: mode.id } }, 'mode')}>
          {#if saving === 'mode'}<Spinner size={11} />{:else}<Icon name={mode.icon} size={13} />{/if}
          {mode.label}
        </Button>
      {/each}
    </div>
    <Field label="Always denied (one pattern per line, * wildcard; matches from the start of a word, start with * to match inside one)">
      <Textarea value={(policy.denyPatterns ?? []).join('\n')} onchange={(event) => patch({ approvalPolicy: { ...policy, denyPatterns: event.currentTarget.value.split('\n').map((line) => line.trim()).filter(Boolean) } }, 'deny')} />
    </Field>
    <Field label="Always allowed tools (comma separated)">
      <Input value={(policy.alwaysAllow ?? []).join(', ')} onchange={(event) => patch({ approvalPolicy: { ...policy, alwaysAllow: event.currentTarget.value.split(',').map((name) => name.trim()).filter(Boolean) } }, 'allow')} />
    </Field>
  </Card>

  <Card as="section" aria-label="About" icon="info" title="About">
    <div class="hl-chips">
      <Chip><Icon name="activity" size={11} />engine {releases.version || store.app?.version}</Chip>
      <Chip><Icon name="cpu" size={11} />node {store.app?.node}</Chip>
      {#if store.copilotOnly}
        <Chip><Icon name="terminal" size={11} />Copilot-only install</Chip>
      {:else}
        <Chip><Icon name="blocks" size={11} />PI SDK 1.8.0</Chip>
        {#if store.app?.openrouter}
          <Chip tone="ok"><Icon name="check" size={11} />OpenRouter ready</Chip>
        {:else if store.app?.openrouterKeyProblem}
          <Chip tone="warn" title={store.app.openrouterKeyProblem.text}><Icon name="key-round" size={11} />key is not OpenRouter's</Chip>
        {:else}
          <Chip><Icon name="key-round" size={11} />no OpenRouter key</Chip>
        {/if}
        {#if store.app?.deepseek}
          <Chip tone="ok"><Icon name="check" size={11} />DeepSeek ready</Chip>
        {:else if store.app?.deepseekKeyProblem}
          <Chip tone="warn" title={store.app.deepseekKeyProblem.text}><Icon name="key-round" size={11} />key is not DeepSeek's</Chip>
        {:else}
          <Chip><Icon name="key-round" size={11} />no DeepSeek key</Chip>
        {/if}
      {/if}
      <Chip>total spend {fmtUsd((store.app?.sessions ?? []).reduce((sum, session) => sum + session.costUsd, 0))}</Chip>
    </div>
    <p class="ws-faint small"><Icon name="folder" size={12} /> Data folder: {store.app?.dataDir}</p>
  </Card>
  {/if}
</div>

<style>
  /* The Agentic Backend card's subsections: one heading row each, set off by a rule above, so the card reads as
     sections under the selected subtab instead of a stack of boxes inside a box. */
  .backend-sub { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; margin-top: 3px; padding-top: 7px; border-top: 1px solid var(--border); }
  .sub-head { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .sub-title { display: inline-flex; align-items: center; gap: 6px; font: 11px var(--mono); text-transform: uppercase; letter-spacing: .06em; color: var(--text); }
  .sub-title :global(svg) { color: var(--muted); }
  .allowed-actions { display: flex; gap: 6px; align-items: center; margin-left: auto; }
  .allowed-list { display: grid; max-height: 240px; overflow: auto; }
  .allowed-row { display: flex; gap: 8px; align-items: center; padding: 2px 6px; cursor: pointer; }
  .allowed-row:hover { background: var(--surface-hover); }
  .allowed-check { margin: 0; flex: none; accent-color: var(--primary); cursor: pointer; }
  .allowed-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Revealed on the row it acts on, like the rail's own row actions. `:global` because the class is on the kit Button,
     a child component: a scoped selector would not reach it. */
  .allowed-row :global(.allowed-only) { flex: none; opacity: 0; }
  .allowed-row:hover :global(.allowed-only), .allowed-row:focus-within :global(.allowed-only) { opacity: 1; }
  .allowed-meta { flex: none; max-width: 55%; font-family: var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .setup-status-row { gap: 8px; }
  :global(.host-chip) { max-width: 100%; min-width: 0; }
  .host-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* A compact page. The rows start at the top: this is a `display: grid` that fills the scroll area, and with the
     default `align-content` its rows stretched with the window height, so one 14px gap turned into 100px of dead space
     between the header, the tab strip and each card. Everything below is what is left of the space. */
  .settings-page { display: grid; align-content: start; gap: 6px; padding: 8px 10px 16px; max-width: 980px; margin: 0 auto; }
  .settings-head { align-items: baseline; justify-content: space-between; gap: 10px; }
  .settings-head h2 { font-size: 13px; }
  .settings-tabs { gap: 2px; }
  .settings-page :global(.settings-tabs .hl-tab) { padding: 3px 10px; font-size: 12px; }
  .settings-subtabs { margin: 0; }
  .settings-subtabs :global(.subtab) { padding: 4px 10px; font-size: .86em; border-bottom-width: 2px; }
  /* These two have always applied to every `section` card in the app (a bare `:global`), not only to this page's; they
     stay as they were so the other screens that render one keep the spacing they have now. */
  :global(section.ws-group) { padding: 10px; }
  :global(section.ws-group .ws-group-head) { padding: 2px 0 4px; }
  /* This page's own cards are tighter: the kit is untouched, the rules above only win outside `.settings-page`. */
  .settings-page :global(section.ws-group) { padding: 7px 9px; gap: 3px; }
  .settings-page :global(section.ws-group .ws-group-head) { padding: 0 0 1px; }
  .settings-page :global(section.ws-group .hl-field) { gap: 3px; }
  .settings-page :global(section.ws-group small.ws-faint) { line-height: 1.35; }
  :global(.ws-btn-small.on) { border-color: var(--primary); color: var(--accent); background: var(--surface-highlight); }
  .hl-settings-meta { justify-content: flex-end; gap: 10px; }
  .hl-saving { display: inline-flex; align-items: center; gap: 6px; font: 11px var(--mono); color: var(--warn); text-transform: uppercase; letter-spacing: .05em; }
  .copilot-status { display: grid; gap: 5px; padding-top: 2px; }
  .copilot-status-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .copilot-error { display: flex; align-items: flex-start; gap: 6px; color: var(--error); font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }
  .copilot-error :global(svg) { flex: none; margin-top: 2px; }
</style>
