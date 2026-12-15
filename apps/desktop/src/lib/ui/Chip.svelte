<script lang="ts">
/**
 * A small status label. `variant`: `chip` (the standard pill, `hl-chip`), `count` (a number badge) or `tag`
 * (a larger label). `tone` colours it: `ok`, `warn`, `err`, `info` (and `accent` for tags); empty is neutral.
 * `quiet` drops the box: plain muted text for information in a header row (a branch, a cost).
 * Anything else (title, aria-*, onclick…) goes to the <span>.
 */
import type { Snippet } from 'svelte';

let {
  variant = 'chip',
  tone = '',
  quiet = false,
  class: extra = '',
  children,
  ...rest
}: {
  variant?: 'chip' | 'count' | 'tag';
  tone?: string;
  /** No box at rest: plain muted text in the row's rhythm, for information that is not a badge. */
  quiet?: boolean;
  class?: string;
  children?: Snippet;
  [key: string]: unknown;
} = $props();

const base = $derived({ chip: 'hl-chip', count: 'ws-count', tag: 'ws-tag' }[variant]);
const quietClass = $derived(quiet ? 'hl-chip-quiet' : '');
</script>

<span {...rest} class={`${base} ${tone} ${quietClass} ${extra}`.trim()}>{@render children?.()}</span>
