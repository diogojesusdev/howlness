<script lang="ts">
/**
 * THE control that collapses and expands a side panel. Every sidebar / column that can fold away uses it, so they
 * all look and behave the same:
 *  - `variant="button"` sits in the panel's header while it is open and collapses it.
 *  - `variant="strip"` is what is left of a collapsed panel: a slim vertical tab with the panel's name that
 *    expands it again. Pass `children` for extras such as a count or a "new" dot.
 * `side` is the screen edge the panel hugs, which picks the arrow direction. Only the button itself is
 * clickable; the header around it is not (one way to do it, everywhere).
 */
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';

let {
  side,
  collapsed,
  label,
  variant = 'button',
  title,
  onToggle,
  children,
}: {
  side: 'left' | 'right';
  collapsed: boolean;
  /** Name of the panel, lower case: "repos and folders panel". Builds "Collapse the …" / "Expand the …". */
  label: string;
  variant?: 'button' | 'strip';
  /** Visible text of the strip ("Workspaces"); also the title of the tab. Defaults to the label. */
  title?: string;
  onToggle: (collapsed: boolean) => void;
  children?: Snippet;
} = $props();

const action = $derived(`${collapsed ? 'Expand' : 'Collapse'} the ${label}`);
const icon = $derived(`panel-${side}-${collapsed ? 'open' : 'close'}` as const);
</script>

{#if variant === 'strip'}
  <button type="button" class="hl-collapse-strip" title={action} aria-label={action} aria-expanded={!collapsed}
    data-side={side} onclick={() => onToggle(!collapsed)}>
    <Icon name={icon} size={15} />
    <span class="hl-collapse-strip-label">{title ?? label}</span>
    {@render children?.()}
  </button>
{:else}
  <button type="button" class="ws-btn-tiny ws-btn-icon hl-collapse-btn" title={action} aria-label={action} aria-expanded={!collapsed}
    data-side={side} onclick={() => onToggle(!collapsed)}>
    <Icon name={icon} size={15} />
  </button>
{/if}

<style>
  .hl-collapse-btn { flex: none; }
  .hl-collapse-strip {
    position: relative; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 8px 4px;
    border: 0; background: transparent; color: var(--muted); font: inherit; cursor: pointer;
  }
  .hl-collapse-strip:hover { color: var(--text); background: rgba(240, 228, 212, 0.04); }
  .hl-collapse-strip-label { writing-mode: vertical-rl; font: 600 12px var(--sans); letter-spacing: .02em; white-space: nowrap; }
  @media (max-width: 900px) {
    .hl-collapse-strip { flex-direction: row; }
    .hl-collapse-strip-label { writing-mode: horizontal-tb; }
  }
</style>
