<script lang="ts">
import { untrack } from 'svelte';
import type { CopilotCliResource } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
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
let working = $state<string | null>(null);
let chosen = $state(untrack(() => loadSubtab(`copilot-${kind}`)));

function matches(name: string, detail: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || name.toLowerCase().includes(q) || detail.toLowerCase().includes(q);
}
const groups = $derived.by(() => {
  const map = new Map<string, CopilotCliResource[]>();
  for (const row of rows) map.set(row.group, [...(map.get(row.group) ?? []), row]);
  return [...map].map(([label, items]) => ({ id: `cli:${label}`, label, items }));
});
const subtabs = $derived([
  ...groups.map((group) => ({ id: group.id, label: group.label, count: group.items.length })),
  ...(shipped.length ? [{ id: 'shipped', label: 'Howlness', count: shipped.length }] : []),
]);
const activeId = $derived(subtabs.find((tab) => tab.id === chosen)?.id ?? subtabs[0]?.id ?? '');
const visibleGroups = $derived(groups.filter((group) => group.id === activeId).map((group) => ({
  ...group,
  items: group.items.filter((row) => matches(row.name, `${row.group} ${row.detail ?? ''}`)),
})));
const shippedVisible = $derived(activeId === 'shipped' ? shipped.filter((item) => matches(item.name, item.description)) : []);
const off = $derived(rows.filter((row) => !row.enabled).length);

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

<section class="ws-group cli" aria-label={`Copilot ${noun}`}>
  <header class="ws-group-head">
    <span class="ws-group-name"><Icon name="terminal" size={14} /> Copilot {noun}</span>
    <span class="ws-count">{rows.length}</span>
    {#if off > 0}<span class="hl-chip warn" title="Switched off in Copilot">{off} off</span>{/if}
    <input class="cli-search" bind:value={query} placeholder={`Filter ${noun}`} spellcheck="false" aria-label={`Filter Copilot ${noun}`} />
    <button type="button" class="ws-btn-small" disabled={store.copilotCliLoading} onclick={() => store.loadCopilotCli()}>
      {#if store.copilotCliLoading}<Spinner size={12} />{:else}<Icon name="rotate-cw" size={12} />{/if} Refresh
    </button>
  </header>
  <p class="ws-faint small">
    Listed by the Copilot CLI itself, including plugin and built-in ones. On and Off change Copilot's own settings, so they also apply
    when you use <code>copilot</code> in a terminal. They take effect for new sessions.
  </p>

  {#if inventory?.error}
    <div class="banner banner-error small"><Icon name="triangle-alert" size={12} /> {inventory.error}</div>
  {/if}
  {#if !inventory && store.copilotCliLoading}
    <p class="ws-faint small"><Spinner size={12} /> Asking the Copilot CLI…</p>
  {/if}

  {#if subtabs.length > 1}
    <div class="subtabs" role="tablist" aria-label={`Copilot ${noun} source`}>
      {#each subtabs as tab (tab.id)}
        <button type="button" role="tab" aria-selected={activeId === tab.id} class="subtab" class:active={activeId === tab.id} onclick={() => pick(tab.id)}>
          {tab.label} <span class="subtab-count">{tab.count}</span>
        </button>
      {/each}
    </div>
  {/if}

  {#each visibleGroups.filter((group) => group.items.length > 0) as group (group.label)}
    <div class="cli-group">
      <div class="cli-group-bar">
        <span class="cli-group-name">{group.label}</span>
        <span class="ws-count">{group.items.length}</span>
        {#if group.items.some((row) => !row.enabled)}<span class="hl-chip warn">{group.items.filter((row) => !row.enabled).length} off</span>{/if}
        <span class="cli-group-actions">
          <button type="button" class="ws-btn-tiny" disabled={working !== null || group.items.every((row) => row.enabled)}
            onclick={() => set(group.items.filter((row) => !row.enabled).map((row) => row.name), true, `all:${group.label}`)}>
            <Icon name="check" size={11} /> Enable all
          </button>
          <button type="button" class="ws-btn-tiny" disabled={working !== null || group.items.every((row) => !row.enabled)}
            onclick={() => set(group.items.filter((row) => row.enabled).map((row) => row.name), false, `all:${group.label}`)}>
            <Icon name="circle-slash" size={11} /> Disable all
          </button>
        </span>
      </div>
      {#each group.items as row (row.name)}
        <div class="cli-item" class:off={!row.enabled}>
          <span class="cli-item-main">
            <span class="cli-item-name">{row.name}{#if !row.enabled}<span class="origin-badge warn">off</span>{/if}</span>
            {#if row.detail}<span class="cli-item-detail" title={row.detail}>{row.detail}</span>{/if}
          </span>
          {#if working === row.name || working === `all:${group.label}`}<Spinner size={12} />{/if}
          <button type="button" class="ws-btn-tiny" disabled={working !== null} aria-pressed={row.enabled}
            title={row.enabled ? 'Disable in Copilot' : 'Enable in Copilot'}
            onclick={() => set([row.name], !row.enabled, row.name)}>
            <Icon name={row.enabled ? 'check' : 'circle-slash'} size={12} /> {row.enabled ? 'On' : 'Off'}
          </button>
        </div>
      {/each}
    </div>
  {/each}

  {#if inventory && !inventory.error && rows.length === 0}
    <p class="ws-faint small">The Copilot CLI lists no {noun}.</p>
  {/if}
  {#if subtabs.length > 0 && visibleGroups.every((group) => group.items.length === 0) && shippedVisible.length === 0}
    <p class="ws-faint small">Nothing matches “{query}”.</p>
  {/if}

  {#if shippedVisible.length > 0}
    <div class="cli-group">
      <div class="cli-group-bar">
        <span class="cli-group-name">Howlness</span>
        <span class="ws-count">{shippedVisible.length}</span>
        <span class="ws-faint small cli-lock"><Icon name="lock" size={11} /> ships with howlness · always on</span>
      </div>
      {#each shippedVisible as item (item.name)}
        <div class="cli-item">
          <span class="cli-item-main">
            <span class="cli-item-name">{item.name}</span>
            <span class="cli-item-detail">{item.description || 'No description'}</span>
          </span>
          <span class="ws-faint small"><Icon name="lock" size={11} /></span>
        </div>
      {/each}
    </div>
  {/if}
</section>

<style>
  .cli { display: grid; gap: 8px; }
  .cli-search { margin-left: auto; width: 200px; }
  .cli-group { display: grid; gap: 4px; margin-top: 6px; }
  .cli-group-bar { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .cli-group-name { font: 11px var(--mono); text-transform: uppercase; letter-spacing: .06em; color: var(--accent); }
  .cli-group-actions { margin-left: auto; display: inline-flex; gap: 6px; }
  .cli-lock { margin-left: auto; display: inline-flex; gap: 4px; align-items: center; }
  .cli-item { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 9px; background: var(--panel); border: 1px solid var(--border); }
  .cli-item.off { opacity: .6; }
  .cli-item-main { display: grid; gap: 2px; min-width: 0; flex: 1; }
  .cli-item-name { display: flex; gap: 7px; align-items: baseline; font-weight: 600; }
  .cli-item-detail { color: var(--muted); font: 10px var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 720px; }
  .origin-badge { font: 9px var(--mono); text-transform: uppercase; letter-spacing: .05em; color: var(--muted); border: 1px solid var(--border-strong); padding: 1px 5px; }
  .origin-badge.warn { color: var(--warn); border-color: var(--warn); }
</style>
