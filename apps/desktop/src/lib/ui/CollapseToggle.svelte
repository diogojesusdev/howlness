<script lang="ts">
/**
 * THE control that collapses and expands a side panel. Every sidebar / column that can fold away uses it, so they
 * all look and behave the same:
 *  - `variant="button"` sits in the panel's header while it is open and collapses it.
 *  - `variant="title"` is the panel's name in that same header: clicking it collapses (or expands) the panel too,
 *    so the whole title is a target, not only the arrow. A real button with the same tooltip.
 *  - `variant="strip"` is what is left of a collapsed panel: a slim vertical tab with the panel's name that
 *    expands it again. It fills the whole length of the strip, so every point of it is clickable. Pass `children`
 *    for extras such as a count or a "new" dot.
 *  - `variant="row"` is that collapsed panel as a compact horizontal header row (a collapsed panel stacked with an
 *    open one in a SideDock); the whole row is the target.
 * `side` is the screen edge the panel hugs, which picks the arrow direction.
 */
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';

let {
  side,
  collapsed,
  label,
  variant = 'button',
  quiet = false,
  title,
  onToggle,
  children,
}: {
  side: 'left' | 'right';
  collapsed: boolean;
  /** Name of the panel, lower case: "repos and folders panel". Builds "Collapse the …" / "Expand the …". */
  label: string;
  variant?: 'button' | 'strip' | 'title' | 'row';
  /** No outline at rest on the `button` variant (side-panel chrome); hover and focus bring the box back. */
  quiet?: boolean;
  /** Visible text of the strip, row or title ("Workspaces"); also the title of the tab. Defaults to the label. */
  title?: string;
  onToggle: (collapsed: boolean) => void;
  children?: Snippet;
} = $props();

const action = $derived(`${collapsed ? 'Expand' : 'Collapse'} the ${label}`);
const icon = $derived(`panel-${side}-${collapsed ? 'open' : 'close'}` as const);
</script>

{#if variant === 'title'}
  <button type="button" class="hl-collapse-title" title={action} aria-expanded={!collapsed} data-side={side}
    onclick={() => onToggle(!collapsed)}>{title ?? label}{@render children?.()}</button>
{:else if variant === 'row'}
  <button type="button" class="hl-collapse-row" title={action} aria-label={action} aria-expanded={!collapsed}
    data-side={side} onclick={() => onToggle(!collapsed)}>
    <Icon name={icon} size={15} />
    <span class="hl-collapse-row-label">{title ?? label}</span>
    {@render children?.()}
  </button>
{:else if variant === 'strip'}
  <button type="button" class="hl-collapse-strip" title={action} aria-label={action} aria-expanded={!collapsed}
    data-side={side} onclick={() => onToggle(!collapsed)}>
    <Icon name={icon} size={15} />
    <span class="hl-collapse-strip-label">{title ?? label}</span>
    {@render children?.()}
  </button>
{:else}
  <button type="button" class="ws-btn-tiny ws-btn-icon hl-collapse-btn" class:ws-btn-quiet={quiet} title={action} aria-label={action} aria-expanded={!collapsed}
    data-side={side} onclick={() => onToggle(!collapsed)}>
    <Icon name={icon} size={15} />
  </button>
{/if}

<style>
  .hl-collapse-btn { flex: none; }
  .hl-collapse-btn:not(:hover) { background: transparent; }
  .hl-collapse-title {
    min-width: 0; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; letter-spacing: inherit;
    text-transform: inherit; text-align: left; cursor: pointer;
  }
  .hl-collapse-title:hover { color: var(--text); }
  .hl-collapse-title:focus-visible, .hl-collapse-strip:focus-visible, .hl-collapse-row:focus-visible { outline: 1px solid var(--primary); outline-offset: -2px; }
  /* A collapsed panel: the button fills the whole strip (or row), not just its label. */
  .hl-collapse-strip {
    position: relative; display: flex; flex-direction: column; align-items: center; justify-content: flex-start; gap: 8px; padding: 8px 4px;
    flex: 1 1 auto; align-self: stretch; width: 100%; min-height: 0;
    border: 0; background: transparent; color: var(--muted); font: inherit; cursor: pointer;
  }
  .hl-collapse-strip:hover { color: var(--text); background: color-mix(in srgb, var(--text-bright) 6%, transparent); }
  .hl-collapse-strip-label { writing-mode: vertical-rl; font: 600 var(--type-hint) var(--sans); white-space: nowrap; }
  .hl-collapse-row {
    display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 10px; flex: none;
    border: 0; background: transparent; color: var(--muted); font: inherit; text-align: left; cursor: pointer;
  }
  .hl-collapse-row:hover { color: var(--text); background: color-mix(in srgb, var(--text-bright) 6%, transparent); }
  .hl-collapse-row-label { font: 600 var(--type-hint) var(--sans); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  @media (max-width: 900px) {
    .hl-collapse-strip { flex-direction: row; }
    .hl-collapse-strip-label { writing-mode: horizontal-tb; }
  }
</style>
