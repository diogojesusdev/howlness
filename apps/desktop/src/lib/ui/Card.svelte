<script lang="ts">
/**
 * A bordered surface. `group` is the standard panel card (optionally with a title row and actions);
 * `empty` is the dashed centred card for "nothing here yet" states.
 */
import type { Snippet } from 'svelte';

let {
  as: tag = 'div',
  variant = 'group',
  title,
  class: extra = '',
  actions,
  children,
  ...rest
}: {
  /** Element to render: `section` (with an aria-label) and `form` are common. */
  as?: 'div' | 'section' | 'form' | 'article';
  variant?: 'group' | 'empty';
  title?: string;
  class?: string;
  /** Buttons shown at the right of the title row. */
  actions?: Snippet;
  children: Snippet;
  /** Anything else (id, style, aria-*, data-*, handlers) goes straight to the element. */
  [key: string]: unknown;
} = $props();
</script>

<svelte:element this={tag} {...rest} class={`${variant === 'empty' ? 'hl-empty-card' : 'ws-group'} ${extra}`.trim()}>
  {#if title || actions}
    <div class="ws-group-head">
      {#if title}<span class="ws-group-name">{title}</span>{/if}
      {@render actions?.()}
    </div>
  {/if}
  {@render children()}
</svelte:element>
