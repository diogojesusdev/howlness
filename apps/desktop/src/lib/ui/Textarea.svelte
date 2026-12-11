<script lang="ts">
/**
 * The multi-line text field. `bind:value` works; `bind:el` gives you the element. Everything else (rows,
 * placeholder, maxlength, oninput, onkeydown…) goes straight to the <textarea>.
 *
 * `autosize` makes the height follow the text: it grows as lines are added or a value is loaded, shrinks when they
 * are removed, never goes under `minRows` (3) and stops at `maxRows` (20) or 40% of the window, then scrolls.
 */
import type { HTMLTextareaAttributes } from 'svelte/elements';
import { fitTextarea } from './autosize';

let {
  value = $bindable(),
  el = $bindable(),
  class: extra = '',
  autosize = false,
  minRows = 3,
  maxRows = 20,
  ...rest
}: Omit<HTMLTextareaAttributes, 'value' | 'class'> & {
  value?: string | null | undefined;
  el?: HTMLTextAreaElement | null | undefined;
  class?: string;
  autosize?: boolean;
  minRows?: number;
  maxRows?: number;
} = $props();

function fit() {
  if (autosize && el) fitTextarea(el, { minRows, maxRows });
}

// Reading `value` re-runs this for typing and for a value loaded from outside.
$effect(() => {
  void value;
  fit();
});
</script>

<svelte:window onresize={fit} />
<textarea {...rest} class={extra || undefined} class:hl-autosize={autosize} bind:value bind:this={el}></textarea>

<style>
  .hl-autosize { resize: none; }
</style>
