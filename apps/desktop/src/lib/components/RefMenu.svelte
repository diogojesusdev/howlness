<script lang="ts">
/**
 * The popup of references: opened by `/` (grouped, filtered as the reader types) or, quietly, by a word that clearly
 * names something (at most three rows, no headers). The editor owns the keyboard; this draws the rows and reports
 * a pick. The mouse never takes the caret away from the prompt: rows react to `mousedown`, not focus.
 */
import { REF_GROUPS, type RefCandidate } from '@howlness/protocol';
import { GROUP_ICONS, REF_ICONS } from '../refIcons';
import Icon from './Icon.svelte';
import { railRepos } from '../openspec/railRepos.svelte';
import { sessionRefName } from '../openspec/sessionRef';
import { chatStore } from '../store.svelte';
const store = chatStore();

let {
  items,
  active,
  quiet = false,
  loading = false,
  query = '',
  anchor,
  onpick,
  onclose,
  onhover,
}: {
  items: RefCandidate[];
  active: number;
  quiet?: boolean;
  loading?: boolean;
  query?: string;
  /** Caret box in window coordinates. */
  anchor: { left: number; top: number; bottom: number };
  onpick: (candidate: RefCandidate) => void;
  onclose: () => void;
  onhover: (index: number) => void;
} = $props();

const label = (group: string) => REF_GROUPS.find((entry) => entry.id === group)?.label ?? group;
/** A session row reads as the rail says it (an OpenSpec session: stage and subject), the change only when it is another one. */
function rowLabel(item: RefCandidate): string {
  const found = item.ref.kind === 'session' ? store.session(item.ref.id) : null;
  if (!found) return item.label;
  const change = found.openspec?.change;
  return sessionRefName(found, { from: store.changeOfSession(store.sessionId), names: change ? railRepos.names(store.sessionIndex.changeHome(found) ?? found.scopeId, change) : null }).text;
}
const above = $derived(anchor.top > window.innerHeight - anchor.bottom || anchor.bottom + 300 > window.innerHeight);
const left = $derived(Math.max(8, Math.min(anchor.left, window.innerWidth - 380)));
let list = $state<HTMLElement | undefined>();

$effect(() => {
  void active;
  list?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
});
</script>

<div class="hl-refmenu" class:quiet role="listbox" aria-label="References"
  style={`left:${left}px;${above ? `bottom:${window.innerHeight - anchor.top + 6}px` : `top:${anchor.bottom + 6}px`}`}
  onmousedown={(event) => event.preventDefault()}>
  {#if !quiet}
    <div class="hl-refmenu-head">
      <span>{query ? `References matching “${query}”` : 'Reference something'}</span>
      <button type="button" class="hl-refmenu-x" aria-label="Close the reference menu" title="Close (Esc)" onclick={onclose}><Icon name="x" size={12} /></button>
    </div>
  {/if}
  <div class="hl-refmenu-list" bind:this={list}>
    {#each items as item, index (`${item.ref.kind}:${item.ref.id}`)}
      {#if !quiet && (index === 0 || items[index - 1]!.group !== item.group)}
        <div class="hl-refmenu-group"><Icon name={GROUP_ICONS[item.group]} size={11} /> {label(item.group)}</div>
      {/if}
      <button type="button" role="option" aria-selected={index === active} data-active={index === active} class="hl-refmenu-row" class:on={index === active}
        onmouseenter={() => onhover(index)} onclick={() => onpick(item)}>
        <Icon name={REF_ICONS[item.ref.kind]} size={13} />
        <span class="hl-refmenu-label">{rowLabel(item)}</span>
        {#if item.detail}<span class="hl-refmenu-detail">{item.detail}</span>{/if}
        {#if index === active}<kbd class="hl-refmenu-key" title="Press Tab to add this reference">Tab</kbd>{/if}
      </button>
    {/each}
    {#if items.length === 0}
      <div class="hl-refmenu-empty">{loading ? 'Looking…' : 'Nothing matches. Keep typing, or press Esc.'}</div>
    {/if}
  </div>
  <div class="hl-refmenu-foot">
    {#if quiet}<kbd class="hl-refmenu-key">Tab</kbd> adds it · Esc dismisses{:else}<kbd class="hl-refmenu-key">Tab</kbd> adds to prompt · ↑↓ move · Esc closes · <span class="hl-refmenu-tip">try /files, /branch, /openspec</span>{/if}
  </div>
</div>

<style>
  .hl-refmenu {
    position: fixed; z-index: 80; width: min(370px, calc(100vw - 16px)); max-height: 320px; display: flex; flex-direction: column;
    background: var(--panel, #1c1814); border: 1px solid var(--border-strong); box-shadow: 0 10px 28px color-mix(in srgb, var(--black) 50%, transparent);
    font: var(--type-hint)/1.4 var(--chat); color: var(--text);
  }
  .hl-refmenu.quiet { width: min(340px, calc(100vw - 16px)); }
  .hl-refmenu-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 8px; color: var(--muted); border-bottom: 1px solid var(--border); font-size: var(--type-hint); }
  .hl-refmenu-x { display: inline-flex; border: 0; background: transparent; color: var(--muted); padding: 2px; cursor: pointer; }
  .hl-refmenu-x:hover { color: var(--text); }
  .hl-refmenu-list { overflow-y: auto; padding: 3px 0; }
  .hl-refmenu-group { display: flex; align-items: center; gap: 5px; padding: 6px 8px 2px; font-size: var(--type-micro); color: var(--muted); }
  .hl-refmenu-row { display: flex; align-items: center; gap: 7px; width: 100%; padding: 4px 8px; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; font: inherit; }
  .hl-refmenu-row :global(svg) { flex: none; color: var(--primary); }
  .hl-refmenu-row.on { background: color-mix(in srgb, var(--primary) 20%, transparent); }
  .hl-refmenu-label { flex: none; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-refmenu-detail { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: var(--type-hint); text-align: right; }
  .hl-refmenu-empty { padding: 8px; color: var(--muted); }
  .hl-refmenu-foot { padding: 4px 8px; border-top: 1px solid var(--border); color: var(--muted); font-size: var(--type-hint); }
  .hl-refmenu-tip { opacity: 0.8; }
  .hl-refmenu-key {
    flex: none; display: inline-block; padding: 0 4px; border: 1px solid var(--border-strong); border-bottom-width: 2px;
    font: 600 var(--type-micro)/1.4 var(--mono, monospace); color: var(--text); background: color-mix(in srgb, var(--text) 6%, transparent);
  }
  .hl-refmenu-row .hl-refmenu-key { color: var(--primary); border-color: color-mix(in srgb, var(--primary) 55%, transparent); }
</style>
