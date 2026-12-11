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
  size = 'md',
  icon,
  busy = false,
  disabled = false,
  pressed,
  title,
  type = 'button',
  class: extra = '',
  onclick,
  children,
}: {
  variant?: 'default' | 'primary' | 'ghost' | 'danger';
  /** `sm` is the compact toolbar size, `md` the normal one. */
  size?: 'sm' | 'md';
  icon?: IconName;
  /** Swaps the icon for a spinner and disables the button. */
  busy?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  /** Tooltip: explain what the button does when its label is short. */
  title?: string;
  type?: 'button' | 'submit';
  class?: string;
  onclick?: (event: MouseEvent) => void;
  children: Snippet;
} = $props();

const base = $derived(
  variant === 'primary' ? 'ws-btn-new'
  : variant === 'ghost' ? 'ws-btn-ghost'
  : variant === 'danger' ? 'ws-btn-danger'
  : size === 'sm' ? 'ws-btn-tiny' : 'ws-btn-small');
const px = $derived(size === 'sm' ? 12 : 13);
</script>

<button {type} class={`${base} ${pressed ? 'on' : ''} ${busy ? 'is-busy' : ''} ${extra}`.trim()} {title}
  disabled={disabled || busy} aria-pressed={pressed} {onclick}>
  {#if busy}<Spinner size={px - 2} />{:else if icon}<Icon name={icon} size={px} />{/if}{@render children()}
</button>
