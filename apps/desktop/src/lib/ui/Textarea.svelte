<script lang="ts">
/**
 * The multi-line text field. `bind:value` works; `bind:el` gives you the element. Everything else (rows,
 * placeholder, maxlength, oninput, onkeydown…) goes straight to the <textarea>.
 */
import type { HTMLTextareaAttributes } from 'svelte/elements';

let {
  value = $bindable(),
  el = $bindable(),
  class: extra = '',
  ...rest
}: Omit<HTMLTextareaAttributes, 'value' | 'class'> & {
  value?: string | null | undefined;
  el?: HTMLTextAreaElement | null | undefined;
  class?: string;
} = $props();
</script>

<textarea {...rest} class={extra || undefined} bind:value bind:this={el}></textarea>
