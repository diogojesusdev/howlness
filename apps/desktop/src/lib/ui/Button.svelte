<script lang="ts">
/**
 * A text button, optionally with a leading icon. One place for the app's button looks:
 * `default` (outlined), `primary` (amber outline, for "Add" / "New"), `ghost` (quiet), `danger` (destructive).
 * Icon-only actions use `IconButton`, never this with an empty label.
 */
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import type { IconName } from '../icons';

let {
  variant = 'default',
  size,
  icon,
  busy = false,
  disabled = false,
  pressed,
  quiet = false,
  title,
  type = 'button',
  href,
  class: extra = '',
  onclick,
  children,
  ...rest
}: {
  variant?: 'default' | 'primary' | 'ghost' | 'danger' | 'send' | 'save';
  /** `sm` is the compact toolbar size, `md` the normal one. Primary / ghost / send / save have one size. */
  size?: 'sm' | 'md';
  icon?: IconName;
  /** Swaps the icon for a spinner and disables the button. */
  busy?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  /** No outline at rest (the box comes back on hover and focus). For chrome that should not draw lines. */
  quiet?: boolean;
  /** Tooltip: explain what the button does when its label is short. */
  title?: string;
  type?: 'button' | 'submit';
  /** Renders a link that looks like the button (downloads, external pages). */
  href?: string;
  class?: string;
  onclick?: (event: MouseEvent) => void;
  children: Snippet;
  /** Anything else (aria-*, data-*, id, style, onmouseenter…) goes straight to the <button>. */
  [key: string]: unknown;
} = $props();

const sizeClass = $derived(size === 'sm' ? 'ws-btn-tiny' : size === 'md' ? 'ws-btn-small' : '');
const base = $derived(
  variant === 'primary' ? 'ws-btn-new'
  : variant === 'ghost' ? 'ws-btn-ghost'
  : variant === 'send' ? 'ws-btn-send'
  : variant === 'save' ? 'ws-btn-save'
  : variant === 'danger' ? `${sizeClass} ws-btn-danger`
  : size === 'sm' ? 'ws-btn-tiny' : 'ws-btn-small');
const px = $derived(size === 'sm' ? 12 : 13);
const quietClass = $derived(quiet ? 'ws-btn-quiet' : '');
</script>

{#if href}
  <a {...rest} {href} class={`${base} ${quietClass} ${extra}`.trim()} {title} {onclick}>
    {#if icon}<Icon name={icon} size={px} />{/if}{@render children()}
  </a>
{:else}
<button {...rest} {type} class={`${base} ${quietClass} ${pressed ? 'on' : ''} ${busy ? 'is-busy' : ''} ${extra}`.trim()} {title}
  disabled={disabled || busy} aria-pressed={pressed} {onclick}>
  {#if busy}<Spinner size={px - 2} />{:else if icon}<Icon name={icon} size={px} />{/if}{@render children()}
</button>
{/if}
