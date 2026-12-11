<script lang="ts">
/**
 * One tab button. `variant` picks the family: `page` (the tabs under a page header), `sub` (a row of sub-tabs
 * inside a card), `top` (the app's top bar), `panel` (the small tabs inside a side panel). `selected` marks the
 * current tab. Give the row `role="tablist"` and pass `role="tab"` + `aria-selected` when it is a real tab set;
 * anything else (aria-*, data-*, title, onclick) goes straight to the <button>.
 */
import type { Snippet } from 'svelte';

let {
  variant = 'page',
  selected = false,
  class: extra = '',
  children,
  ...rest
}: {
  variant?: 'page' | 'sub' | 'top' | 'panel';
  selected?: boolean;
  class?: string;
  children: Snippet;
  [key: string]: unknown;
} = $props();

const base = $derived({ page: 'ws-tab', sub: 'subtab', top: 'hl-tab', panel: 'os-tab' }[variant]);
const on = $derived(selected ? (variant === 'page' || variant === 'sub' ? 'active' : 'on') : '');
</script>

<button type="button" {...rest} class={`${base} ${on} ${extra}`.trim()}>{@render children()}</button>
