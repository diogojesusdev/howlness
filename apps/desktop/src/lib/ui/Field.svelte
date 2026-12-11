<script lang="ts">
/**
 * A labelled form field: a caption above the control (an `Input`, `Textarea`, `Select`, anything) and an
 * optional hint under it. Use it instead of hand-writing `<label class="hl-field"><span>…</span>…</label>`.
 * `variant="os"` is the denser OpenSpec form style.
 */
import type { Snippet } from 'svelte';

let {
  label,
  caption,
  hint,
  variant = 'default',
  class: extra = '',
  children,
  ...rest
}: {
  /** Plain-text caption. */
  label?: string;
  /** Rich caption (markup, a reset link…) instead of `label`. */
  caption?: Snippet;
  hint?: string;
  variant?: 'default' | 'os';
  class?: string;
  children: Snippet;
  [key: string]: unknown;
} = $props();
</script>

<label {...rest} class={`${variant === 'os' ? 'os-field' : 'hl-field'} ${extra}`.trim()}>
  <span class={variant === 'os' ? 'os-field-label' : undefined}>{#if caption}{@render caption()}{:else}{label}{/if}</span>
  {@render children()}
  {#if hint}<small class="ws-faint">{hint}</small>{/if}
</label>
