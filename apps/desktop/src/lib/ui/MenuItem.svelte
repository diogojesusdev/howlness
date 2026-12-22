<script lang="ts">
import Icon from '../components/Icon.svelte';
import { ACTIONS, type ActionLook, type ActionName } from '../actions';
/** One row of a popup menu (`Menu`). `danger` tints destructive rows. */
import type { Snippet } from 'svelte';

let {
  action,
  danger: isDanger,
  disabled = false,
  title,
  immediate = false,
  class: extra = '',
  onclick,
  children,
  ...rest
}: {
  /** What it does, from `lib/actions.ts`: gives the icon, and the red of a destructive one. */
  action?: ActionName;
  danger?: boolean;
  disabled?: boolean;
  /** Hover text for the app's own tooltip: it goes out as `data-tip`, never a native `title`. */
  title?: string;
  /** Show the tip at once instead of after the app's 350 ms. */
  immediate?: boolean;
  class?: string;
  onclick?: (event: MouseEvent) => void;
  children: Snippet;
  [key: string]: unknown;
} = $props();
const look = $derived<ActionLook | null>(action ? ACTIONS[action] : null);
const danger = $derived(isDanger ?? !!look?.danger);
const tip = $derived(title ? { 'data-tip': title, ...(immediate ? { 'data-tip-immediate': '' } : {}) } : {});
</script>

<button type="button" role="menuitem" {...rest} {...tip} class={`ws-menu-item ${danger ? 'danger' : ''} ${extra}`.trim()} {disabled} {onclick}>{#if look}<Icon name={look.icon} size={14} />{/if}{@render children()}</button>
