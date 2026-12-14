<script lang="ts">
import Chip from '../ui/Chip.svelte';
import Card from '../ui/Card.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import { untrack } from 'svelte';
import type { CopilotCliResource } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import ResourceFilter from './ResourceFilter.svelte';
import ResourceItem from './ResourceItem.svelte';
import ResourceTabs from './ResourceTabs.svelte';
import Spinner from './Spinner.svelte';
import { activeTab, matches } from '../resourceFilter';
import { loadSubtab, saveSubtab } from '../subtab-store';

export interface ShippedItem {
  name: string;
  description: string;
}

let {
  kind,
  /** Howlness-shipped entries: always listed, never switchable. */
  shipped = [],
}: {
  kind: 'skill' | 'mcp';
  shipped?: ShippedItem[];
} = $props();

const noun = $derived(kind === 'skill' ? 'skills' : 'MCP servers');
const inventory = $derived(store.copilotCli);
const rows = $derived<CopilotCliResource[]>((kind === 'skill' ? inventory?.skills : inventory?.mcp) ?? []);

let query = $state('');
// A howlness:settings link names the entry it is about: show just that one, once.
$effect(() => {
  const focus = store.settingsFocus;
  if (!focus || focus.level !== 'app' || focus.section !== (kind === 'skill' ? 'skills' : 'mcp')) return;
  query = focus.name ?? '';
  store.settingsFocus = null;
});
let working = $state<string | null>(null);
let chosen = $state(untrack(() => loadSubtab(`copilot-${kind}`)));

const filtering = $derived(query.trim() !== '');
/** What the filter keeps, in every source tab: the tabs count it, the open one lists it. */
const groups = $derived.by(() => {
  const map = new Map<string, CopilotCliResource[]>();
  for (const row of rows) map.set(row.group, [...(map.get(row.group) ?? []), row]);
  return [...map].map(([label, all]) => ({
    id: `cli:${label}`,
    label,
    all,
    items: filtering ? all.filter((row) => matches(query, row.name, row.group, row.detail)) : all,
  }));
});
const shippedKept = $derived(filtering ? shipped.filter((item) => matches(query, item.name, item.description)) : shipped);
const subtabs = $derived([
  ...groups.map((group) => ({ id: group.id, label: group.label, count: group.items.length })),
  ...(shipped.length ? [{ id: 'shipped', label: 'Howlness', count: shippedKept.length }] : []),
]);
const activeId = $derived(activeTab(subtabs, chosen, filtering));
const group = $derived(groups.find((entry) => entry.id === activeId) ?? null);
const off = $derived(rows.filter((row) => !row.enabled).length);
const kept = $derived(subtabs.reduce((sum, tab) => sum + tab.count, 0));

function pick(id: string): void {
  chosen = id;
  saveSubtab(`copilot-${kind}`, id);
}

async function set(names: string[], enabled: boolean, key: string): Promise<void> {
  if (enabled && kind === 'mcp' && !window.confirm(`Enable ${names.length === 1 ? names[0] : `${names.length} MCP servers`} in the Copilot CLI? It starts the program its entry names.`)) return;
  working = key;
  try {
    await store.toggleCopilotCli(kind, names, enabled);
  } finally {
    working = null;
  }
}
</script>

<Card as="section" class="cli" aria-label={`Copilot ${noun}`} icon="terminal" title={`Copilot ${noun}`}>
  {#snippet actions()}
    <Chip variant="count">{filtering ? `${kept}/${rows.length + shipped.length}` : rows.length}</Chip>
    {#if off > 0}<Chip tone="warn" title="Switched off in Copilot">{off} off</Chip>{/if}
    <ResourceFilter bind:value={query} noun={noun} />
    <span class="grow"></span>
    <IconButton icon="rotate-cw" label={`Ask the Copilot CLI for its ${noun} again`} disabled={store.copilotCliLoading} busy={store.copilotCliLoading} onclick={() => store.loadCopilotCli()} />
  {/snippet}
  <p class="ws-faint small cli-blurb" title="Listed by the Copilot CLI itself, including plugin and built-in ones. On and Off change Copilot's own settings, so they also apply when you use copilot in a terminal. They take effect for new sessions.">
    Listed by the Copilot CLI itself, plugin and built-in ones too. On and Off change Copilot's own settings, for new sessions.
  </p>

  {#if inventory?.error}
    <div class="banner banner-error small"><Icon name="triangle-alert" size={12} /> {inventory.error}</div>
  {/if}
  {#if !inventory && store.copilotCliLoading}
    <p class="ws-faint small"><Spinner size={12} /> Asking the Copilot CLI…</p>
  {/if}

  <ResourceTabs tabs={subtabs} active={activeId} {filtering} label={`Copilot ${noun} source`} onpick={pick} />

  {#if group && group.items.length > 0}
    <div class="cli-group-bar">
      <span class="cli-group-name">{group.label}</span>
      <Chip variant="count">{group.items.length}</Chip>
      {#if group.items.some((row) => !row.enabled)}<Chip tone="warn">{group.items.filter((row) => !row.enabled).length} off</Chip>{/if}
      {#if !filtering}
        <span class="cli-group-actions">
          <Button size="sm" disabled={working !== null || group.items.every((row) => row.enabled || row.blockedBy)} onclick={() => set(group.items.filter((row) => !row.enabled && !row.blockedBy).map((row) => row.name), true, `all:${group.label}`)}>
            <Icon name="check" size={11} /> Enable all
          </Button>
          <Button size="sm" disabled={working !== null || group.items.every((row) => !row.enabled)} onclick={() => set(group.items.filter((row) => row.enabled).map((row) => row.name), false, `all:${group.label}`)}>
            <Icon name="circle-slash" size={11} /> Disable all
          </Button>
        </span>
      {/if}
    </div>
    <div class="rg">
      {#each group.items as row (row.name)}
        <ResourceItem name={row.name} desc={row.blockedBy ?? row.detail ?? ''} mono title={row.blockedBy ?? row.detail ?? undefined} off={!row.enabled}>
          {#snippet badges()}{#if row.blockedBy}<span class="ri-badge warn" title={row.blockedBy}>blocked by plugin</span>{:else if !row.enabled}<span class="ri-badge warn">off</span>{/if}{/snippet}
          {#snippet actions()}
            {#if working === row.name || working === `all:${group.label}`}<Spinner size={12} />{/if}
            <Button size="sm" disabled={working !== null || (!!row.blockedBy && !row.enabled)} pressed={row.enabled} title={row.blockedBy ?? (row.enabled ? 'Disable in Copilot' : 'Enable in Copilot')} onclick={() => set([row.name], !row.enabled, row.name)}>
              <Icon name={row.enabled ? 'check' : 'circle-slash'} size={12} /> {row.enabled ? 'On' : 'Off'}
            </Button>
          {/snippet}
        </ResourceItem>
      {/each}
    </div>
  {/if}

  {#if activeId === 'shipped' && shippedKept.length > 0}
    <div class="cli-group-bar">
      <span class="cli-group-name">Howlness</span>
      <Chip variant="count">{shippedKept.length}</Chip>
      <span class="ws-faint small cli-lock"><Icon name="lock" size={11} /> ships with howlness · always on</span>
    </div>
    <div class="rg">
      {#each shippedKept as item (item.name)}
        <ResourceItem name={item.name} desc={item.description || 'No description'} title={item.description}>
          {#snippet actions()}<span class="ws-faint small"><Icon name="lock" size={11} /></span>{/snippet}
        </ResourceItem>
      {/each}
    </div>
  {/if}

  {#if inventory && !inventory.error && rows.length === 0}
    <p class="ws-faint small">The Copilot CLI lists no {noun}.</p>
  {:else if filtering && kept === 0}
    <p class="ws-faint small">No {noun} match &ldquo;{query.trim()}&rdquo;.</p>
  {/if}
</Card>

<style>
  :global(.cli) { display: grid; gap: 5px; }
  :global(.cli .grow) { flex: 1; }
  .cli-blurb { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cli-group-bar { display: flex; gap: 6px; align-items: center; }
  .cli-group-name { font: 11px var(--mono); text-transform: uppercase; letter-spacing: .06em; color: var(--accent); }
  .cli-group-actions { margin-left: auto; display: inline-flex; gap: 5px; }
  .cli-lock { margin-left: auto; display: inline-flex; gap: 4px; align-items: center; }
</style>
