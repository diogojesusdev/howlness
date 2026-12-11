<script lang="ts">
/**
 * A small status label. `variant`: `chip` (the standard pill, `hl-chip`), `count` (a number badge) or `tag`
 * (a larger label). `tone` colours it: `ok`, `warn`, `err`, `info` (and `accent` for tags); empty is neutral.
 * Anything else (title, aria-*, onclick…) goes to the <span>.
 */
import type { Snippet } from 'svelte';

let {
  variant = 'chip',
  tone = '',
  class: extra = '',
  children,
  ...rest
}: {
  variant?: 'chip' | 'count' | 'tag';
  tone?: string;
  class?: string;
  children?: Snippet;
  [key: string]: unknown;
} = $props();

const base = $derived({ chip: 'hl-chip', count: 'ws-count', tag: 'ws-tag' }[variant]);
</script>

<span {...rest} class={`${base} ${tone} ${extra}`.trim()}>{@render children?.()}</span>
