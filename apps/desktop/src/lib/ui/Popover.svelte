<script lang="ts">
/**
 * A small panel opened from a trigger (details, a picker, a list of hidden tabs). The `trigger` snippet draws the
 * button and gets `{ open, toggle }`; the children are the panel. The panel is lifted out of the page flow by
 * `floating`, so no card or one-line header can clip it. A click outside or Escape closes it.
 * For a list of actions use `Menu` / `MenuItem` inside it.
 */
import type { Snippet } from 'svelte';
import { floating } from './floating';

let {
  open = $bindable(false),
  align = 'start',
  prefer,
  maxHeight = 420,
  label,
  class: extra = '',
  trigger,
  children,
}: {
  open?: boolean;
  /** Which edge of the trigger the panel lines up with. */
  align?: 'start' | 'end';
  /** Open below (or above) the trigger whenever it fits there. */
  prefer?: 'down' | 'up';
  maxHeight?: number;
  /** Accessible name of the panel. */
  label: string;
  /** Extra class for the panel. */
  class?: string;
  trigger: Snippet<[{ open: boolean; toggle: () => void }]>;
  children: Snippet;
} = $props();

let wrap = $state<HTMLElement | null>(null);
let layer = $state<HTMLElement | null>(null);

const toggle = () => (open = !open);

function outside(event: MouseEvent) {
  if (!open) return;
  // The path is fixed when the click is dispatched: a control inside the panel may already have been removed by the
  // time this runs at the window (a Select closes its list on pick), and its own click must still count as inside.
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  if ((wrap && path.includes(wrap)) || (layer && path.includes(layer))) return;
  const target = event.target as Node | null;
  if (target && (wrap?.contains(target) || layer?.contains(target))) return;
  open = false;
}

function key(event: KeyboardEvent) {
  // A confirmation asked from this panel sits on top of it, and Escape answers that first.
  if (open && event.key === 'Escape' && !document.querySelector('[data-hl-dialog][role="alertdialog"]')) {
    open = false;
    wrap?.querySelector<HTMLElement>('button, a')?.focus();
  }
}
</script>

<svelte:window onclick={outside} onkeydown={key} />

<span class="ws-pop-wrap" bind:this={wrap}>
  {@render trigger({ open, toggle })}
  {#if open}
    <div class={`ws-pop ${extra}`.trim()} role="dialog" aria-label={label} bind:this={layer} use:floating={{ align, maxHeight, prefer }}>
      {@render children()}
    </div>
  {/if}
</span>

<style>
  .ws-pop-wrap { position: relative; display: inline-flex; align-items: center; }
  .ws-pop { position: fixed; z-index: var(--layer-popover); min-width: 200px; max-width: min(460px, calc(100vw - 16px)); overflow-y: auto; padding: 8px; border: 1px solid var(--border-strong); background: var(--surface-raised); box-shadow: var(--shadow-pop); }
</style>
