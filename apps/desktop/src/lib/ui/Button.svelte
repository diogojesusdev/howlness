<script lang="ts">
import { ACTIONS, type ActionName } from '../actions';
/**
 * A text button, optionally with a leading icon. Three strengths and one warning, the same everywhere:
 * `primary` (filled amber) is the one thing this surface is for: at most one in view per card, dialog or page head;
 * `default` (outlined) is every other action; `quiet` (no outline at rest) is for chrome and secondary ways out;
 * `danger` (filled red) is the button that does the irreversible thing, inside a confirmation. The button that only
 * leads there, at rest on a page, is `danger` + `quiet`: red words, no fill.
 * Icon-only actions use `IconButton`, never this with an empty label. A choice between options is `Segmented`.
 */
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import type { IconName } from '../icons';

let {
  variant = 'default',
  size,
  icon: ownIcon,
  action,
  busy = false,
  disabled = false,
  pressed,
  quiet = false,
  title,
  immediate = false,
  note,
  noteTip,
  type = 'button',
  href,
  class: extra = '',
  onclick,
  children,
  ...rest
}: {
  variant?: 'default' | 'primary' | 'danger';
  /** `sm` is the compact toolbar size (24px), `md` (default) the normal one (30px). */
  size?: 'sm' | 'md';
  icon?: IconName;
  /** What it does, from `lib/actions.ts`: gives the icon. Prefer it to `icon`. */
  action?: ActionName;
  /** Swaps the icon for a spinner and disables the button. */
  busy?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  /** No outline at rest (the box comes back on hover and focus). For chrome that should not draw lines. */
  quiet?: boolean;
  /** Tooltip: explain what the button does when its label is short. It goes out as `data-tip`, never a native title. */
  title?: string;
  /** Show the tip at once instead of after the app's 350 ms: for dense screens of small targets (a graph). */
  immediate?: boolean;
  /** A second, smaller line inside the button under its label (e.g. "all repos" on an action that runs once for the whole change). */
  note?: string;
  /** The tip of that second line (defaults to the note's own words). */
  noteTip?: string;
  type?: 'button' | 'submit';
  /** Renders a link that looks like the button (downloads, external pages). */
  href?: string;
  class?: string;
  onclick?: (event: MouseEvent) => void;
  children: Snippet;
  /** Anything else (aria-*, data-*, id, style, onmouseenter…) goes straight to the <button>. */
  [key: string]: unknown;
} = $props();

const base = $derived(`${size === 'sm' ? 'ws-btn-tiny' : 'ws-btn-small'}${variant === 'default' ? '' : ` ws-btn-${variant}`}`);
const icon = $derived(ownIcon ?? (action ? ACTIONS[action].icon : undefined));
const px = $derived(size === 'sm' ? 12 : 13);
const quietClass = $derived(quiet ? 'ws-btn-quiet' : '');
/** The tip is the app's own (`data-tip`); it is applied here so no Button grows a native one. */
const tip = $derived(title ? { 'data-tip': title, ...(immediate ? { 'data-tip-immediate': '' } : {}) } : {});
</script>

{#snippet content()}
  {#if note}
    <span class="ws-btn-stack"><span class="ws-btn-label">{@render children()}</span><span class="ws-btn-note" data-tip-immediate data-tip={noteTip ?? note}>{note}</span></span>
  {:else}{@render children()}{/if}
{/snippet}

{#if href}
  <a {...rest} {...tip} {href} class={`${base} ${quietClass} ${extra}`.trim()} {onclick}>
    {#if icon}<Icon name={icon} size={px} />{/if}{@render content()}
  </a>
{:else}
<button {...rest} {...tip} {type} class={`${base} ${quietClass} ${pressed ? 'on' : ''} ${busy ? 'is-busy' : ''} ${extra}`.trim()}
  disabled={disabled || busy} aria-pressed={pressed} {onclick}>
  {#if busy}<Spinner size={px - 2} />{:else if icon}<Icon name={icon} size={px} />{/if}{@render content()}
</button>
{/if}
