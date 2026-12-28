<script lang="ts">
/**
 * Every window that opens over the page. It owns the parts each dialog used to draw for itself: the backdrop, the title
 * on the left, one ✕ on the right, the scrolling body, the footer with Cancel then the main action at the bottom right,
 * Escape and a click on the backdrop, and the keyboard focus (it moves in, stays in while Tab is pressed, and goes back
 * to the control that opened it).
 *
 * `viewer` is the fixed 80% frame of a document viewer or editor; without it the dialog is as tall as its content.
 * With `onsubmit` the body and footer are one form, so Enter in a field presses the main action.
 * For a yes/no question do not build one of these: `await confirmAction({ … })` (see ./confirm.svelte.ts).
 */
import { onMount, type Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import type { IconName } from '../icons';
import IconButton from './IconButton.svelte';
import { modalFocus } from './modalFocus';
import { backdropPress } from './backdropPress';

let {
  title,
  icon,
  label,
  subtitle,
  role = 'dialog',
  width,
  viewer = false,
  locked = false,
  closeLabel = 'Close',
  class: extra = '',
  bodyClass = '',
  onclose,
  onsubmit,
  head,
  bar,
  heading,
  children,
  footer,
  ...rest
}: {
  title: string;
  icon?: IconName;
  /** Accessible name when it should say more than the title. */
  label?: string;
  /** Quiet text after the title: the file, the change, the pull request it is about. */
  subtitle?: string;
  role?: 'dialog' | 'alertdialog';
  /** Widest the dialog gets, in px; it never outgrows the window. */
  width?: number;
  /** A document viewer or editor: fixed height, the document inside is what scrolls. */
  viewer?: boolean;
  /** Work is under way: Escape, the backdrop and ✕ wait. */
  locked?: boolean;
  closeLabel?: string;
  class?: string;
  bodyClass?: string;
  onclose: () => void;
  onsubmit?: () => void;
  /** Controls at the right of the title row, before the ✕. */
  head?: Snippet;
  /** A row under the title that stays put while the body scrolls: what is picked, a filter. */
  bar?: Snippet;
  /** Replaces the plain title text (a title with a link or a code path in it); `title` still names the dialog. */
  heading?: Snippet;
  children: Snippet;
  /** The buttons: Cancel first, the main action last. */
  footer?: Snippet;
  /** Anything else (data-*, an attachment, onwheel) goes to the dialog element. */
  [key: string]: unknown;
} = $props();

let dialog = $state<HTMLElement | null>(null);
const press = backdropPress();
onMount(() => modalFocus(() => dialog));

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** Only the dialog on top answers the keyboard: one opened from another leaves the lower one alone. */
function onTop(): boolean {
  const open = document.querySelectorAll('[data-hl-dialog]');
  return !!dialog && open[open.length - 1] === dialog;
}
function close(): void {
  if (!locked) onclose();
}
function onkeydown(event: KeyboardEvent): void {
  if (!onTop()) return;
  if (event.key === 'Escape' && !event.defaultPrevented) {
    // A menu or list opened from the dialog closes first; it lives in the body, above the dialog.
    if (role === 'dialog' && document.querySelector('.ws-pop, .ws-combo-list, .ws-menu-lifted, .hl-picker-pop')) return;
    event.preventDefault();
    close();
  } else if (event.key === 'Tab' && dialog && dialog.contains(document.activeElement)) {
    const stops = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
    if (!stops.length) return;
    const first = stops[0]!;
    const last = stops[stops.length - 1]!;
    const at = document.activeElement;
    if (event.shiftKey && (at === first || at === dialog)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && at === last) { event.preventDefault(); first.focus(); }
  }
}
</script>

<svelte:window {onkeydown} />

{#snippet body()}
  <div class={`hl-modal-body ${bodyClass}`.trim()}>{@render children()}</div>
  {#if footer}<footer class="hl-modal-foot">{@render footer()}</footer>{/if}
{/snippet}

<div class="hl-modal-backdrop" role="presentation" onmousedown={press.down} onclick={(event) => { event.stopPropagation(); if (press.closes(event)) close(); }}>
  <div {...rest} class={`hl-modal hl-dialog ${viewer ? 'hl-dialog-viewer' : ''} ${extra}`.trim()} {role} aria-modal="true" aria-label={label ?? title}
    tabindex="-1" data-hl-dialog bind:this={dialog} style:width={width ? `min(${width}px, 100%)` : undefined}>
    <header class="hl-modal-head">
      {#if icon}<Icon name={icon} size={15} />{/if}
      <h2>{#if heading}{@render heading()}{:else}{title}{/if}{#if subtitle}<span class="hl-dialog-sub">{subtitle}</span>{/if}</h2>
      {@render head?.()}
      <IconButton quiet icon="x" label={closeLabel} disabled={locked} onclick={close} />
    </header>
    {@render bar?.()}
    {#if onsubmit}
      <form class="hl-dialog-form" onsubmit={(event) => { event.preventDefault(); onsubmit(); }}>{@render body()}</form>
    {:else}{@render body()}{/if}
  </div>
</div>
