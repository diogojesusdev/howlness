<script lang="ts">
/**
 * One skill, agent, MCP server or CLI row, drawn the same everywhere (Configure and a workspace's Capabilities): the
 * name with its badges, one line of description, and the row's controls at the right. Rows go in a `.rg` grid, which
 * lays them out in two columns where there is room. `onopen` makes the text a button (to open the editor).
 */
import type { Snippet } from 'svelte';

let {
  name,
  desc = '',
  mono = false,
  title,
  off = false,
  changed = false,
  selected = false,
  onopen,
  badges,
  actions,
}: {
  name: string;
  desc?: string;
  /** The description is a command or an address: set in the code face. */
  mono?: boolean;
  /** The full text on hover: a path, a command. */
  title?: string;
  off?: boolean;
  /** This workspace overrides it: an accent bar on the left says so at a glance. */
  changed?: boolean;
  selected?: boolean;
  onopen?: () => void;
  badges?: Snippet;
  actions?: Snippet;
} = $props();
</script>

<div class="ri" class:off class:changed class:on={selected} {title}>
  {#if onopen}
    <button type="button" class="ri-main" onclick={onopen}>{@render body()}</button>
  {:else}
    <div class="ri-main">{@render body()}</div>
  {/if}
  {#if actions}<div class="ri-actions">{@render actions()}</div>{/if}
</div>

{#snippet body()}
  <span class="ri-name"><span class="ri-label">{name}</span>{@render badges?.()}</span>
  {#if desc}<span class="ri-desc" class:mono>{desc}</span>{/if}
{/snippet}

<style>
  .ri { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 3px 6px 3px 8px; background: var(--panel); border: 1px solid var(--border); color: var(--text); }
  .ri.off { opacity: .6; }
  .ri.changed { border-left: 3px solid var(--info); padding-left: 6px; }
  .ri:hover, .ri.on { border-color: var(--primary); background: #2a2413; }
  .ri-main { all: unset; display: grid; gap: 1px; min-width: 0; flex: 1; }
  button.ri-main { cursor: pointer; }
  .ri-name { display: flex; align-items: baseline; gap: 6px; min-width: 0; font-weight: 600; font-size: 12.5px; }
  .ri-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ri-desc { color: var(--muted); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ri-desc.mono { font: 10.5px var(--mono); }
  .ri-actions { display: inline-flex; align-items: center; gap: 3px; flex: none; }

  /* The list: two columns where there is room (each at least 440px), one in a narrow window. */
  :global(.rg) { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 440px), 1fr)); gap: 4px; align-items: stretch; }
  :global(.rg > .rs-span) { grid-column: 1 / -1; }
  :global(.ri-badge) { flex: none; font: 9px var(--mono); text-transform: uppercase; letter-spacing: .05em; color: var(--muted); border: 1px solid var(--border-strong); padding: 0 4px; line-height: 14px; font-weight: 400; }
  :global(.ri-badge.warn) { color: var(--warn); border-color: rgba(201, 150, 46, 0.6); }
  :global(.ri-badge.ok) { color: var(--ok); border-color: rgba(122, 162, 100, 0.55); }
  :global(.ri-badge.edited) { color: #edd9b7; border-color: rgba(217, 164, 65, 0.7); }
  :global(.ri-badge.os-only) { display: inline-flex; align-items: center; gap: 3px; color: var(--info); border-color: color-mix(in srgb, var(--info) 55%, transparent); background: color-mix(in srgb, var(--info) 12%, transparent); }
</style>
