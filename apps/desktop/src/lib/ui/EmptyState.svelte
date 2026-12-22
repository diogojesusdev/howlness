<script lang="ts">
/**
 * What a list or pane says when there is nothing in it: what belongs here, and the one thing to do about it.
 * `line` is the one-line version for a small list inside a panel. Waiting is not empty: that is `Loading`.
 */
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import type { IconName } from '../icons';

let {
  icon,
  title,
  line = false,
  class: extra = '',
  children,
  action,
  ...rest
}: {
  icon?: IconName;
  /** "No artifacts yet": short, no full stop. */
  title?: string;
  line?: boolean;
  class?: string;
  /** One sentence: what lands here, or what to do next. */
  children?: Snippet;
  /** The button that puts the first thing here. */
  action?: Snippet;
  [key: string]: unknown;
} = $props();
</script>

{#if line}
  <p {...rest} class={`hl-none-line ${extra}`.trim()}>{#if title}{title}{children ? ' ' : ''}{/if}{@render children?.()}{@render action?.()}</p>
{:else}
  <div {...rest} class={`hl-none-block ${extra}`.trim()}>
    {#if icon}<Icon name={icon} size={22} />{/if}
    {#if title}<strong>{title}</strong>{/if}
    {#if children}<p>{@render children()}</p>{/if}
    {#if action}<div class="hl-none-action">{@render action()}</div>{/if}
  </div>
{/if}
