<script lang="ts">
/**
 * The one search box over a list: a magnifier, "Search <noun>", how many match, and a ✕ once something is typed.
 * Escape clears it (an empty one lets the key through, so it can close the popup it sits in).
 * Searching inside an open document is a different job: that is Ctrl+F (`components/FileFind.svelte`).
 */
import type { HTMLInputAttributes } from 'svelte/elements';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import IconButton from './IconButton.svelte';
import Input from './Input.svelte';

let {
  value = $bindable(''),
  noun,
  label,
  shown,
  total,
  busy = false,
  el = $bindable(),
  class: extra = '',
  onkeydown,
  onclear,
  ...rest
}: Omit<HTMLInputAttributes, 'value' | 'class' | 'type' | 'onkeydown' | 'placeholder'> & {
  value?: string;
  /** What is searched, plural and lower case: "skills", "models", "files". */
  noun: string;
  /** Accessible name when it should say more than "Search <noun>". */
  label?: string;
  /** With both, "3 of 40" shows while something is typed. */
  shown?: number;
  total?: number;
  /** The search is asked elsewhere and has not answered yet. */
  busy?: boolean;
  el?: HTMLInputElement | null;
  class?: string;
  onkeydown?: (event: KeyboardEvent) => void;
  onclear?: () => void;
} = $props();

function clear(): void {
  value = '';
  onclear?.();
  el?.focus();
}
function key(event: KeyboardEvent): void {
  if (event.key === 'Escape' && value) {
    event.preventDefault();
    event.stopPropagation();
    clear();
    return;
  }
  onkeydown?.(event);
}
</script>

<div class={`hl-search ${extra}`.trim()}>
  <Icon name="search" size={13} />
  <Input {...rest} bind:value bind:el type="text" placeholder={`Search ${noun}`} aria-label={label ?? `Search ${noun}`} spellcheck={false} autocomplete="off" onkeydown={key} />
  {#if busy}<Spinner size={11} />{/if}
  {#if value}
    {#if shown !== undefined && total !== undefined}<span class="hl-search-count" aria-live="polite">{shown} of {total}</span>{/if}
    <IconButton bare icon="x" label="Clear the search" onclick={clear} />
  {/if}
</div>
