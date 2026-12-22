<script lang="ts">
/**
 * A button that opens a menu of `MenuItem`s. Without `text` it is the "⋯" of a row: everything the row can do besides
 * its one or two visible controls. With `text` ("Add") it is a normal button with a caret, for one verb with several
 * ways to do it. Any click on an item closes the menu, which is lifted out of its list so nothing clips it.
 */
import { tick, type Snippet } from 'svelte';
import type { IconName } from '../icons';
import Icon from '../components/Icon.svelte';
import Button from './Button.svelte';
import IconButton from './IconButton.svelte';
import Menu from './Menu.svelte';

let {
  label,
  text,
  icon,
  variant = 'default',
  size = 'sm',
  quiet = true,
  disabled = false,
  busy = false,
  title,
  class: extra = '',
  children,
}: {
  /** What the menu is about: "More for Secret guard". */
  label: string;
  /** Words on the button. */
  text?: string;
  icon?: IconName;
  /** With `text` only. */
  variant?: 'default' | 'primary';
  size?: 'sm' | 'md';
  quiet?: boolean;
  disabled?: boolean;
  busy?: boolean;
  /** Hover text when it should say more than `label`. */
  title?: string;
  class?: string;
  children: Snippet<[{ close: () => void }]>;
} = $props();

let open = $state(false);
let wrap = $state<HTMLElement | null>(null);
let menu = $state<HTMLElement | null>(null);
const close = () => { open = false; };

async function toggle(event: MouseEvent): Promise<void> {
  event.stopPropagation();
  open = !open;
  if (!open) return;
  await tick();
  menu?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
}

function outside(event: MouseEvent): void {
  if (!open) return;
  const path = event.composedPath();
  if ((wrap && path.includes(wrap)) || (menu && path.includes(menu))) return;
  close();
}

function key(event: KeyboardEvent): void {
  if (!open) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
    wrap?.querySelector<HTMLElement>('button')?.focus();
    return;
  }
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  if (!step || !menu) return;
  event.preventDefault();
  const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  items[(at + step + items.length) % items.length]?.focus();
}
</script>

<svelte:window onclick={outside} onkeydown={key} />

<span class="hl-menubtn" bind:this={wrap}>
  {#if text}
    <Button {size} {variant} {disabled} {busy} class={extra} {icon} aria-label={label === text ? undefined : label} {title} aria-expanded={open} aria-haspopup="menu" onclick={toggle}>{text}<Icon name="chevron-down" size={12} /></Button>
  {:else}
  <IconButton {size} {quiet} {disabled} {busy} class={extra} icon={icon ?? 'more'} {label} {title} expanded={open} aria-haspopup="menu" onclick={toggle} />
  {/if}
  {#if open}
    <Menu lift preferDown aria-label={label} onclick={(event: MouseEvent) => { event.stopPropagation(); close(); }}
      {@attach (node: HTMLElement) => { menu = node; return () => { menu = null; }; }}>{@render children({ close })}</Menu>
  {/if}
</span>
