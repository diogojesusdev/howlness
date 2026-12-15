<script lang="ts">
import { onMount } from 'svelte';
import { hookAction, hookTrigger, type HookInfo, type HookOrigin } from '@howlness/protocol';
import { store } from '../store.svelte';
import { brainstormPrompt, frequencyLabel, groupHooks, modeLabel, outcomeLabel, outcomeTone, scopeLine, waitsOn } from '../hooks';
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

let { focus = null }: { focus?: string | null } = $props();

let when = $state('');
let what = $state('');
let extra = $state('');
let model = $state(store.picks.model ?? '');
let thinking = $state(store.picks.thinking || 'medium');
let presetId = $state(store.picks.presetId ?? '');
let starting = $state(false);
let query = $state('');
/** The hook open in the editor: its id, `new` for a new one, or null. */
let editing = $state<string | null>(null);
let running = $state<string | null>(null);

onMount(() => {
  void store.loadHooks();
});

/** Which list shows: the user's hooks, or the ones howlness ships. */
let origin = $state<HookOrigin>('user');

// A settings link naming a hook (howlness:settings/app/hooks/<id>) opens it: the user's own first, else the shipped one.
$effect(() => {
  if (!focus) return;
  const hook = store.hooks.find((item) => item.id === focus && item.origin !== 'builtin') ?? store.hooks.find((item) => item.id === focus);
  if (!hook) return;
  origin = hook.origin ?? 'user';
  editing = keyOf(hook);
});

const yours = $derived(store.hooks.filter((hook) => hook.origin !== 'builtin'));
const shipped = $derived(store.hooks.filter((hook) => hook.origin === 'builtin'));
const groups = $derived(groupHooks(yours, query));
const shippedGroups = $derived(groupHooks(shipped, query));
const offCount = $derived(yours.filter((hook) => !hook.enabled).length);
/** The editor key of a listed hook: a shipped hook and the user's copy share an id. */
const keyOf = (hook: HookInfo): string => (hook.origin === 'builtin' ? `builtin:${hook.id}` : hook.id);
const modelOptions = $derived((store.app?.models ?? []).map((item) => ({ value: `${item.provider}/${item.id}`, label: item.name || item.id, hint: item.provider })));
const efforts = ['minimal', 'low', 'medium', 'high', 'xhigh'].map((value) => ({ value, label: value }));
const agentOptions = $derived(store.presets.filter((preset) => !preset.hidden && !preset.disabled).map((preset) => ({ value: preset.id, label: preset.name })));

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

async function copy(hook: HookInfo): Promise<void> {
  const made = await store.copyHook(hook.id);
  if (!made) return;
  origin = 'user';
  editing = made.id;
}
const triggerNames = (hook: HookInfo) => hook.triggers.map((spec) => hookTrigger(spec.on)?.label ?? spec.on);
const summary = (hook: HookInfo) => hook.description || `${triggerNames(hook).join(' · ')} → ${hook.actions.map((action) => hookAction(action)?.label ?? action).join(', ') || 'nothing yet'}`;
</script>

<div class="hk-page">
  <Card as="section" icon="sparkles" title="Brainstorm a hook" aria-label="Brainstorm an agentic hook">
    <p class="ws-faint small hk-blurb">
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
        <Select options={agentOptions} value={presetId} onchange={(next) => (presetId = next)} ariaLabel="Agent" placeholder="Default agent" />
      </div>
      <Button icon="pencil" pressed={editing === 'new'} title="Skip the brainstorm and fill in the hook editor yourself" onclick={() => { origin = 'user'; editing = 'new'; }}>Build a hook manually instead</Button>
      <Button variant="primary" icon="message-square-plus" busy={starting} disabled={starting} onclick={() => void brainstorm()}>Brainstorm agentic hook</Button>
    </div>
  </Card>

  <Card as="section" icon="zap" title="Hooks" aria-label="Agentic hooks">
    {#snippet actions()}
      <Chip variant="count">{store.hooks.length}</Chip>
      {#if offCount}<span class="ws-tab-badge warn" title={`${offCount} of your hooks switched off`}>{offCount} off</span>{/if}
      <ResourceFilter bind:value={query} noun="hooks" />
      <span class="grow"></span>
      {#if store.hooksDir}<IconButton icon="open-explorer" label={`Show ${store.hooksDir} in the file explorer`} onclick={() => void store.openHooksFolder()} />{/if}
      <IconButton icon="rotate-cw" label="Read the hook files again" onclick={() => void store.loadHooks()} />
      <Button icon="plus" pressed={editing === 'new'} onclick={() => { origin = 'user'; editing = editing === 'new' ? null : 'new'; }}>New hook</Button>
    {/snippet}
    <p class="ws-faint small hk-blurb">
      Prompts or commands that run at moments of a session and may allow, deny, rewrite, send back or act. A hook that
      fails or times out is skipped, never blocking the session. Kept as files in <code>{store.hooksDir || '~/.howlness/customize/agentic-hooks'}</code>.
    </p>

    <ResourceTabs tabs={[{ id: 'user', label: 'Your library', count: yours.length }, { id: 'builtin', label: 'Howlness', count: shipped.length }]}
      active={origin} label="Hook source" onpick={(id) => (origin = id as HookOrigin)} />

    {#if !store.hooksLoaded}
      <div class="ws-faint small hk-loading"><Spinner size={11} /> Reading your hooks…</div>
    {:else if origin === 'builtin'}
      <p class="ws-faint small hk-origin">
        Hooks that ship with howlness. They start <strong>off</strong>; switch one on here, or per workspace in Workspace settings → Capabilities.
        Open one to read exactly what it does, or <strong>Copy to my hooks</strong> to change it: your copy replaces the shipped one.
      </p>
      {#if shippedGroups.length === 0}
        <p class="ws-faint small">No shipped hook matches &ldquo;{query.trim()}&rdquo;.</p>
      {/if}
      {#each shippedGroups as group (group.id)}
        <div class="hk-group-head">
          <span class="hk-group-name">{group.label}</span>
          <span class="ws-faint small">{group.description}</span>
        </div>
        <div class="rg">
          {#each group.hooks as hook (hook.id)}
            {@render row(hook)}
          {/each}
        </div>
      {/each}
    {:else}
      {#if editing === 'new'}<HookEditor onClose={() => (editing = null)} />{/if}

      {#if yours.length === 0}
        {#if editing !== 'new'}
          <Card variant="empty" icon="zap" title="No hooks of your own yet">
            <p class="ws-faint small">Brainstorm one above, start from <strong>New hook</strong>, or copy one howlness ships from the <strong>Howlness</strong> tab.</p>
          </Card>
        {/if}
      {:else if groups.length === 0}
        <p class="ws-faint small">No hook matches &ldquo;{query.trim()}&rdquo;.</p>
      {:else}
        {#each groups as group (group.id)}
          <div class="hk-group-head">
            <span class="hk-group-name">{group.label}</span>
            <span class="ws-faint small">{group.description}</span>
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
</div>

{#snippet row(hook: HookInfo)}
  {@const builtin = hook.origin === 'builtin'}
  {@const key = keyOf(hook)}
  {@const frequency = frequencyLabel(hook)}
  <ResourceItem name={hook.name || hook.id} desc={summary(hook)} off={!hook.enabled || !!hook.shadowed} selected={editing === key}
    title={`${hook.path || 'Ships with howlness'}\n${triggerNames(hook).join(', ')} · ${scopeLine(hook.scope)}`}
    onopen={() => (editing = editing === key ? null : key)}>
    {#snippet badges()}
      {#each triggerNames(hook) as name (name)}<span class="ri-badge">{name}</span>{/each}
      <span class="ri-badge hk-mode" title="How it runs">{modeLabel(hook)}</span>
      {#if waitsOn(hook)}<span class="ri-badge" title="The session waits for this hook">waits</span>{/if}
      {#if frequency}<span class="ri-badge" title="How often it fires">{frequency}</span>{/if}
      {#if hook.tag}<span class="ri-badge hk-tag" title="The sessions it is meant for">{hook.tag}</span>{/if}
      {#if hook.overrides}<span class="ri-badge" title="Your copy runs instead of the hook howlness ships">replaces shipped</span>{/if}
      {#if hook.shadowed}<span class="ri-badge" title="You copied this hook: your copy runs instead">your copy runs</span>{/if}
      {#if hook.scope.mode !== 'all'}<span class="ri-badge" title={scopeLine(hook.scope)}>{hook.scope.mode === 'include' ? 'scoped' : 'excludes'}</span>{/if}
      {#if hook.errors.length}<span class="ri-badge warn" title={hook.errors.join('\n')}>{hook.errors.length} problem{hook.errors.length === 1 ? '' : 's'}</span>{/if}
    {/snippet}
    {#snippet actions()}
      {#if hook.lastRun}
        <Chip tone={outcomeTone(hook.lastRun.outcome)} title={`Last run ${new Date(hook.lastRun.at).toLocaleString()}${hook.lastRun.detail ? `: ${hook.lastRun.detail}` : ''}`}>{outcomeLabel(hook.lastRun.outcome)}</Chip>
      {/if}
      {#if !builtin && hook.triggers.some((spec) => spec.on === 'schedule')}
        <IconButton icon="play" label={`Run ${hook.name} now`} busy={running === hook.id} disabled={!!running || hook.errors.length > 0} onclick={(event: MouseEvent) => { event.stopPropagation(); void runNow(hook); }} />
      {/if}
      {#if builtin}
        <IconButton icon="copy" label={hook.shadowed ? `${hook.name} is already in your hooks` : `Copy ${hook.name} to my hooks`} disabled={!!hook.shadowed}
          onclick={(event: MouseEvent) => { event.stopPropagation(); void copy(hook); }} />
      {/if}
      <Button size="sm" pressed={hook.enabled} disabled={(hook.errors.length > 0 && !hook.enabled) || !!hook.shadowed}
        title={hook.shadowed ? 'Your copy runs instead: switch that one' : hook.enabled ? 'Switch it off' : 'Switch it on'}
        onclick={(event: MouseEvent) => { event.stopPropagation(); void store.setHookEnabled(hook.id, !hook.enabled, hook.origin ?? 'user'); }}>
        <Icon name={hook.enabled ? 'check' : 'circle-slash'} size={12} /> {hook.enabled ? 'On' : 'Off'}
      </Button>
      {#if !builtin}
        <IconButton icon="trash" label={`Delete ${hook.name}`} onclick={(event: MouseEvent) => { event.stopPropagation(); void remove(hook); }} />
      {/if}
    {/snippet}
  </ResourceItem>
  {#if editing === key}<div class="rs-span"><HookEditor {hook} onClose={() => (editing = null)} onCopy={builtin ? () => void copy(hook) : undefined} /></div>{/if}
{/snippet}

<style>
  .hk-page { display: grid; gap: 8px; }
  .hk-blurb { margin: 0 0 6px; }
  .hk-boxes { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 8px 10px; }
  .hk-start { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
  .hk-start-picks { display: flex; gap: 6px; flex-wrap: wrap; flex: 1; min-width: 0; }
  .hk-start-picks :global(.hl-select) { min-width: 150px; }
  .hk-group-head { display: flex; align-items: baseline; gap: 8px; margin: 10px 0 4px; }
  .hk-group-head:first-of-type { margin-top: 4px; }
  .hk-group-name { font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
  .hk-loading { display: inline-flex; align-items: center; gap: 6px; }
  .hk-origin { margin: 6px 0 0; }
  .hk-page :global(.hk-mode) { color: var(--primary); border-color: rgba(217, 164, 65, 0.45); }
  .hk-page :global(.hk-tag) { color: var(--info); border-color: color-mix(in srgb, var(--info) 45%, transparent); }
</style>
