<script lang="ts">
import type { Snippet } from 'svelte';
import type { IconName } from '../icons';
import Icon from './Icon.svelte';
import '../theme/header-sessions.css';

/**
 * One group of sessions in a session's chat header — what a lead launched, the sub-agents a session spawned: a quiet
 * toggle with the name, the live count and a chevron, and the rows under it while it is open. Both groups of the header
 * are this component, so they look and fold the same way; each brings its own rows (`.hl-sess-row`).
 */
let {
  icon,
  label,
  title = undefined,
  count,
  open,
  ontoggle,
  groupClass = '',
  ariaLabel = undefined,
  part = 'all',
  children,
}: {
  icon: IconName;
  /** The visible name of the group: "Sub-agents from this session". */
  label: string;
  /** Hover text for the toggle. */
  title?: string;
  /** How many sessions the group holds: the toggle and its count show only with at least one. */
  count: number;
  open: boolean;
  ontoggle: () => void;
  /** Extra class on the wrapper (the e2e suite and the styles of a group's own rows hang off it). */
  groupClass?: string;
  ariaLabel?: string;
  /** `all`: the toggle and its rows together. `toggle` / `list`: only one of them, so the header can put the toggle on
   *  another line (a lead's role row) while the rows stay in the strip; both parts share one `open`. */
  part?: 'all' | 'toggle' | 'list';
  children: Snippet;
} = $props();
</script>

{#snippet toggle(inline: boolean)}
  <button type="button" class="hl-group-toggle" class:hl-group-inline={inline} aria-expanded={open} {title} onclick={ontoggle}>
    <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} />
    <Icon name={icon} size={11} />
    <span class="hl-group-label">{label}</span>
    <span class="hz-sess-count">{count}</span>
  </button>
{/snippet}

{#if count > 0}
  {#if part === 'toggle'}
    {@render toggle(true)}
  {:else if part === 'all' || open}
    <div class={`hl-group ${groupClass}`.trim()} role="group" aria-label={ariaLabel ?? label}>
      {#if part === 'all'}{@render toggle(false)}{/if}
      {#if open}
        <ul class="hl-group-list" aria-label={ariaLabel ?? label}>
          {@render children()}
        </ul>
      {/if}
    </div>
  {/if}
{/if}
