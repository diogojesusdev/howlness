<script lang="ts">
/**
 * The single-line text field: text, search, password, number, url or date. Same look everywhere (the theme styles
 * the element), so pick this instead of a raw `<input>`. Checkboxes, radios and file pickers stay native.
 * `bind:value` works; `bind:el` gives you the element (to focus it). Everything else (placeholder, oninput,
 * onkeydown, aria-label, min/max, disabled…) goes straight to the <input>.
 */
import type { HTMLInputAttributes } from 'svelte/elements';

let {
  value = $bindable(),
  el = $bindable(),
  type = 'text',
  class: extra = '',
  ...rest
}: Omit<HTMLInputAttributes, 'type' | 'value' | 'class'> & {
  value?: string | number | null | undefined;
  el?: HTMLInputElement | null | undefined;
  type?: 'text' | 'search' | 'password' | 'number' | 'url' | 'date';
  class?: string;
} = $props();
</script>

{#if type === 'number'}
  <input {...rest} class={extra || undefined} type="number" bind:value bind:this={el} />
{:else if type === 'password'}
  <input {...rest} class={extra || undefined} type="password" bind:value bind:this={el} />
{:else if type === 'search'}
  <input {...rest} class={extra || undefined} type="search" bind:value bind:this={el} />
{:else if type === 'date'}
  <input {...rest} class={extra || undefined} type="date" bind:value bind:this={el} />
{:else if type === 'url'}
  <input {...rest} class={extra || undefined} type="url" bind:value bind:this={el} />
{:else}
  <input {...rest} class={extra || undefined} type="text" bind:value bind:this={el} />
{/if}
