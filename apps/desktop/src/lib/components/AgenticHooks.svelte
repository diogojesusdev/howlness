<script lang="ts">
import { onMount, tick } from 'svelte';
import { hookAction, hookTrigger, type HookInfo, type HookOrigin } from '@howlness/protocol';
import { store } from '../store.svelte';
import { brainstormPrompt, frequencyLabel, groupHooks, modeLabel, OPENSPEC_SECTION, outcomeLabel, outcomeTone, scopeLine, splitOpenSpec, waitsOn } from '../hooks';
import Button from '../ui/Button.svelte';
import Card from '../ui/Card.svelte';
import Chip from '../ui/Chip.svelte';
import Field from '../ui/Field.svelte';
import IconButton from '../ui/IconButton.svelte';
import Select from '../ui/Select.svelte';
import Textarea from '../ui/Textarea.svelte';
import Icon from './Icon.svelte';
import ResourceFilter from './ResourceFilter.svelte';
import ResourceItem from './ResourceItem.svelte';
import ResourceTabs from './ResourceTabs.svelte';
import HookEditor from './HookEditor.svelte';
import Spinner from './Spinner.svelte';

let { focus = null, onFocusHandled }: { focus?: string | null; onFocusHandled: () => void } = $props();

type CreationView = 'brainstorm' | 'manual';
let creation = $state<CreationView | null>(null);
let creationPanel = $state<HTMLDivElement>();
let newHookButton: HTMLButtonElement | undefined;

let when = $state('');
let what = $state('');
let extra = $state('');
let model = $state(store.picks.model ?? '');
let thinking = $state(store.picks.thinking || 'medium');
let presetId = $state(store.picks.presetId ?? '');
let starting = $state(false);
let query = $state('');
let editing = $state<string | null>(null);
let running = $state<string | null>(null);

onMount(() => {
  void store.loadHooks();
});

/** Which list shows: the hooks howlness ships (as shipped or as edited), or the user's own. */
let origin = $state<HookOrigin>('builtin');

/** Each id once: a shipped hook the user edited is listed as their edit. */
const listed = $derived(store.hooks.filter((hook) => !hook.shadowed));
const isHowlness = (hook: HookInfo): boolean => hook.origin === 'builtin' || !!hook.overrides;

// A settings link naming a hook (howlness:settings/app/hooks/<id>) opens it.
$effect(() => {
  if (!focus) return;
  const hook = listed.find((item) => item.id === focus);
  if (!hook) return;
  origin = isHowlness(hook) ? 'builtin' : 'user';
  editing = hook.id;
  creation = null;
  onFocusHandled();
});

const yours = $derived(listed.filter((hook) => !isHowlness(hook)));
const shipped = $derived(listed.filter(isHowlness));
const groups = $derived(groupHooks(yours, query));
// The OpenSpec hooks have a section of their own, so a row never needs a badge to say it is one.
const shippedSplit = $derived(splitOpenSpec(shipped));
const shippedGroups = $derived(groupHooks(shippedSplit.general, query));
const shippedOpenSpec = $derived(groupHooks(shippedSplit.openspec, query).flatMap((group) => group.hooks));
const offCount = $derived(yours.filter((hook) => !hook.enabled).length);
const modelOptions = $derived((store.app?.models ?? []).map((item) => ({ value: `${item.provider}/${item.id}`, label: item.name || item.id, hint: item.provider })));
const efforts = ['minimal', 'low', 'medium', 'high', 'xhigh'].map((value) => ({ value, label: value }));
const agentOptions = $derived(store.presets.filter((preset) => !preset.hidden && !preset.disabled).map((preset) => ({ value: preset.id, label: preset.name })));

async function showCreation(view: CreationView): Promise<void> {
  creation = view;
  await tick();
  creationPanel?.querySelector<HTMLElement>(view === 'brainstorm' ? 'button' : 'input')?.focus();
}

function startCreation(event: MouseEvent): void {
  if (event.currentTarget instanceof HTMLButtonElement) newHookButton = event.currentTarget;
  void showCreation('brainstorm');
}

async function closeCreation(): Promise<void> {
  creation = null;
  await tick();
  newHookButton?.focus();
}

function finishCreation(): void {
  origin = 'user';
  query = '';
  void closeCreation();
}

async function brainstorm(): Promise<void> {
  starting = true;
  try {
    await store.brainstormHook({ prompt: brainstormPrompt({ when, what, extra }), model: model || null, thinking, presetId: presetId || null });
    when = '';
    what = '';
    extra = '';
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    starting = false;
  }
}

async function runNow(hook: HookInfo): Promise<void> {
  running = hook.id;
  try {
    const runs = await store.runHook(hook.id);
    const failed = runs.find((run) => run.outcome === 'failed');
    store.toast(failed ? 'warn' : 'info', failed ? `${hook.name}: ${failed.detail ?? 'failed'}` : `${hook.name} ran${runs[0]?.detail ? `: ${runs[0].detail}` : ''}`);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    running = null;
  }
}

async function remove(hook: HookInfo): Promise<void> {
  if (!window.confirm(`Delete the hook "${hook.name}"? Its file is removed.`)) return;
  await store.deleteHook(hook.id);
  if (editing === hook.id) editing = null;
}

const triggerNames = (hook: HookInfo) => hook.triggers.map((spec) => hookTrigger(spec.on)?.label ?? spec.on);
const summary = (hook: HookInfo) => hook.description || `${triggerNames(hook).join(' · ')} → ${hook.actions.map((action) => hookAction(action)?.label ?? action).join(', ') || 'nothing yet'}`;
</script>

<div class="hk-page">
  {#if creation}
    <div bind:this={creationPanel}>
      {#if creation === 'manual'}
        <HookEditor onClose={closeCreation} onSaved={finishCreation} />
      {:else}
        {@render brainstormForm()}
      {/if}
    </div>
  {/if}

  <!-- Keep any open inline editor mounted while visiting the creation view. -->
  <div hidden={creation !== null}>
    {@render hookList()}
  </div>
</div>

{#snippet brainstormForm()}
  <Card as="section" icon="sparkles" title="Brainstorm a hook" aria-label="Brainstorm an agentic hook">
    {#snippet actions()}
      <span class="grow"></span>
      <Button icon="arrow-left" disabled={starting} onclick={closeCreation}>Back to hooks</Button>
    {/snippet}
    <p class="muted small hk-blurb">
      Say what you want in plain words; leave a box empty if you are not sure. A new session with no workspace works the
      rest out with you and writes the hook.
    </p>
    <div class="hk-boxes">
      <Field label="When should it run?">
        <Textarea bind:value={when} autosize minRows={2} maxRows={6} placeholder="Before the agent commits, or when it says it is done…" />
      </Field>
      <Field label="What should it do?">
        <Textarea bind:value={what} autosize minRows={2} maxRows={6} placeholder="Run the formatter; send it back if the tests were not run…" />
      </Field>
      <Field label="Anything else?">
        <Textarea bind:value={extra} autosize minRows={2} maxRows={6} placeholder="Only in the api repo, never block more than twice…" />
      </Field>
    </div>
    <div class="hk-start">
      <div class="hk-start-picks">
        <Select options={modelOptions} value={model} onchange={(next) => (model = next)} ariaLabel="Model of the brainstorm session" placeholder="Default model" />
        <Select options={efforts} value={thinking} onchange={(next) => (thinking = next)} ariaLabel="Effort" />
        <Select options={agentOptions} value={presetId} onchange={(next) => (presetId = next)} ariaLabel="Persona" placeholder="Default persona" />
      </div>
      <Button icon="pencil" disabled={starting} title="Skip the brainstorm and fill in the hook editor yourself" onclick={() => void showCreation('manual')}>Build manually</Button>
      <Button variant="primary" icon="message-square-plus" busy={starting} disabled={starting} onclick={() => void brainstorm()}>Brainstorm agentic hook</Button>
    </div>
  </Card>
{/snippet}

{#snippet hookList()}
  <Card as="section" icon="zap" title="Hooks" aria-label="Agentic hooks">
    {#snippet actions()}
      <Chip variant="count">{listed.length}</Chip>
      {#if offCount}<span class="ws-tab-badge warn" title={`${offCount} of your hooks switched off`}>{offCount} off</span>{/if}
      <ResourceFilter bind:value={query} noun="hooks" />
      <span class="grow"></span>
      {#if store.hooksDir}<IconButton icon="open-explorer" label={`Show ${store.hooksDir} in the file explorer`} onclick={() => void store.openHooksFolder()} />{/if}
      <IconButton icon="rotate-cw" label="Read the hook files again" onclick={() => void store.loadHooks()} />
      <Button variant="primary" icon="plus" onclick={startCreation}>New hook</Button>
    {/snippet}
    <p class="muted small hk-blurb">
      Prompts or commands that run at moments of a session and may allow, deny, rewrite, send back or act. A hook that
      fails or times out is skipped, never blocking the session. Kept as files in <code>{store.hooksDir || '~/.howlness/customize/agentic-hooks'}</code>.
    </p>

    <ResourceTabs tabs={[{ id: 'builtin', label: 'Howlness', count: shipped.length }, { id: 'user', label: 'Your library', count: yours.length }]}
      active={origin} label="Hook source" onpick={(id) => (origin = id as HookOrigin)} />

    {#if !store.hooksLoaded}
      <div class="muted small hk-loading"><Spinner size={11} /> Reading your hooks…</div>
    {:else if origin === 'builtin'}
      <p class="muted small hk-origin">
        Hooks are experimental and start <strong>off</strong>. Turn one on here or only for a workspace in Workspace settings → Capabilities.
        Open one to read or change it: an edited hook is marked <strong>edited</strong>, and <strong>Revert to original</strong> brings back the shipped one.
      </p>
      {#if shippedGroups.length === 0 && shippedOpenSpec.length === 0}
        <p class="muted small">No shipped hook matches &ldquo;{query.trim()}&rdquo;.</p>
      {/if}
      {#each shippedGroups as group (group.id)}
        <div class="hk-group-head">
          <span class="hk-group-name">{group.label}</span>
          <span class="muted small">{group.description}</span>
        </div>
        <div class="rg">
          {#each group.hooks as hook (hook.id)}
            {@render row(hook)}
          {/each}
        </div>
      {/each}
      {#if shippedOpenSpec.length > 0}
        <div class="hk-section-head">
          <Icon name="layers" size={13} />
          <span class="hk-section-name">{OPENSPEC_SECTION.label}</span>
          <span class="muted small">{OPENSPEC_SECTION.description}</span>
        </div>
        <div class="rg">
          {#each shippedOpenSpec as hook (hook.id)}
            {@render row(hook)}
          {/each}
        </div>
      {/if}
    {:else}
      {#if yours.length === 0}
        <Card variant="empty" icon="zap" title="No hooks of your own yet">
          <p class="muted small">Choose <strong>New hook</strong> to brainstorm one or build it manually. To edit a shipped hook, open the <strong>Howlness</strong> tab.</p>
        </Card>
      {:else if groups.length === 0}
        <p class="muted small">No hook matches &ldquo;{query.trim()}&rdquo;.</p>
      {:else}
        {#each groups as group (group.id)}
          <div class="hk-group-head">
            <span class="hk-group-name">{group.label}</span>
            <span class="muted small">{group.description}</span>
          </div>
          <div class="rg">
            {#each group.hooks as hook (hook.id)}
              {@render row(hook)}
            {/each}
          </div>
        {/each}
      {/if}
    {/if}
  </Card>
{/snippet}

{#snippet row(hook: HookInfo)}
  {@const builtin = isHowlness(hook)}
  {@const key = hook.id}
  {@const frequency = frequencyLabel(hook)}
  <ResourceItem name={hook.name || hook.id} desc={summary(hook)} off={!hook.enabled} selected={editing === key}
    title={`${hook.path || 'Ships with howlness'}\n${triggerNames(hook).join(', ')} · ${scopeLine(hook.scope)}`}
    onopen={() => (editing = editing === key ? null : key)}>
    {#snippet badges()}
      {#each triggerNames(hook) as name (name)}<span class="ri-badge">{name}</span>{/each}
      <span class="ri-badge hk-mode" title="How it runs">{modeLabel(hook)}</span>
      {#if waitsOn(hook)}<span class="ri-badge" title="The session waits for this hook">waits</span>{/if}
      {#if frequency}<span class="ri-badge" title="How often it fires">{frequency}</span>{/if}
      {#if hook.tag && hook.tag !== 'openspec'}<span class="ri-badge hk-tag" title="The sessions it is meant for">{hook.tag}</span>{/if}
      {#if hook.edit?.edited || (hook.overrides && !hook.edit)}<span class="ri-badge edited" title="Changed from the hook howlness ships. Open it to revert.">edited</span>{/if}
      {#if hook.scope.mode !== 'all'}<span class="ri-badge" title={scopeLine(hook.scope)}>{hook.scope.mode === 'include' ? 'scoped' : 'excludes'}</span>{/if}
      {#if hook.errors.length}<span class="ri-badge warn" title={hook.errors.join('\n')}>{hook.errors.length} problem{hook.errors.length === 1 ? '' : 's'}</span>{/if}
    {/snippet}
    {#snippet actions()}
      {#if hook.lastRun}
        <Chip tone={outcomeTone(hook.lastRun.outcome)} title={`Last run ${new Date(hook.lastRun.at).toLocaleString()}${hook.lastRun.detail ? `: ${hook.lastRun.detail}` : ''}`}>{outcomeLabel(hook.lastRun.outcome)}</Chip>
      {/if}
      {#if hook.origin !== 'builtin' && hook.triggers.some((spec) => spec.on === 'schedule')}
        <IconButton icon="play" label={`Run ${hook.name} now`} busy={running === hook.id} disabled={!!running || hook.errors.length > 0} onclick={(event: MouseEvent) => { event.stopPropagation(); void runNow(hook); }} />
      {/if}
      <Button size="sm" pressed={hook.enabled} disabled={hook.errors.length > 0 && !hook.enabled}
        title={hook.enabled ? 'Switch it off' : 'Switch it on'}
        onclick={(event: MouseEvent) => { event.stopPropagation(); void store.setHookEnabled(hook.id, !hook.enabled, hook.origin ?? 'user'); }}>
        <Icon name={hook.enabled ? 'check' : 'circle-slash'} size={12} /> {hook.enabled ? 'On' : 'Off'}
      </Button>
      {#if !builtin}
        <IconButton icon="trash" label={`Delete ${hook.name}`} onclick={(event: MouseEvent) => { event.stopPropagation(); void remove(hook); }} />
      {/if}
    {/snippet}
  </ResourceItem>
  {#if editing === key}
    <!-- A revert or restore swaps the hook under the form: start the form again from it. -->
    {#key `${hook.origin}:${hook.edit?.edited}:${hook.edit?.canRestore}`}
      <div class="rs-span"><HookEditor {hook} onClose={() => (editing = null)} /></div>
    {/key}
  {/if}
{/snippet}

<style>
  .hk-page { min-width: 0; }
  .hk-blurb { margin: 0 0 6px; }
  .hk-boxes { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 8px 10px; }
  .hk-start { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
  .hk-start-picks { display: flex; gap: 6px; flex-wrap: wrap; flex: 1; min-width: 0; }
  .hk-start-picks :global(.hl-select) { min-width: 150px; }
  .hk-group-head { display: flex; align-items: baseline; gap: 8px; margin: 10px 0 4px; }
  .hk-group-head:first-of-type { margin-top: 4px; }
  .hk-group-name { font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
  .hk-section-head { display: flex; align-items: center; gap: 8px; margin: 18px 0 4px; padding-top: 10px; border-top: 1px solid var(--border); color: var(--info); }
  .hk-section-name { font-weight: 700; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; }
  .hk-loading { display: inline-flex; align-items: center; gap: 6px; }
  .hk-origin { margin: 6px 0 0; }
  .hk-page :global(.hk-mode) { color: var(--primary); border-color: color-mix(in srgb, var(--primary) 45%, transparent); }
  .hk-page :global(.hk-tag) { color: var(--info); border-color: color-mix(in srgb, var(--info) 45%, transparent); }
</style>
