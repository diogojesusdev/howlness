<script lang="ts">
/**
 * The popup that holds `MenuItem`s. The caller positions it (usually inside a `position: relative` wrapper).
 * `lift` is for a menu inside a scrolling or clipping list (the session rail): the popup moves to the document body
 * and is placed from its trigger (`floating`), so it opens upward near the bottom edge, stays inside the window and
 * is never cut off by a scroll area.
 */
import type { Snippet } from 'svelte';
import { floating } from './floating';

let {
  lift = false,
  preferDown = false,
  class: extra = '',
  children,
  ...rest
}: {
  lift?: boolean;
  /** With `lift`: open below the anchor whenever it fits there (a dropdown under its button), else flip up. */
  preferDown?: boolean;
  class?: string;
  children: Snippet;
  [key: string]: unknown;
} = $props();

function liftOut(node: HTMLElement, on: boolean) {
  return on ? floating(node, { align: 'end', maxHeight: 420, prefer: preferDown ? 'down' : undefined }) : undefined;
}
</script>

<div role="menu" {...rest} class={`ws-menu ${lift ? 'ws-menu-lifted' : ''} ${extra}`.trim()} use:liftOut={lift}>{@render children()}</div>
