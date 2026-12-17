<script lang="ts">
  /**
   * The find field of a memory list, in the header row of the section it filters: a quiet field, the live count of what
   * it let through, and a clear button. Ctrl/Cmd+F focuses it while its section is on screen, Escape clears it and gives
   * the focus back where it was. The matching itself is the parent's (`filterNotes`/`filterGlossary` in `memoryFind`).
   */
  import { tick } from 'svelte';
  import Input from '../ui/Input.svelte';
  import IconButton from '../ui/IconButton.svelte';

  let {
    query = $bindable(''),
    shown,
    total,
    root,
    label = 'Find in the list',
    placeholder = 'Find',
  }: {
    query?: string;
    /** How many entries the query keeps, and how many there are. */
    shown: number;
    total: number;
    /** The section this field belongs to: Ctrl+F opens it only while that part of the page is on screen. */
    root: HTMLElement | undefined;
    label?: string;
    placeholder?: string;
  } = $props();

  let input = $state<HTMLInputElement | null>(null);
  /** Where the focus was when Ctrl+F opened the field, so Escape can put it back. */
  let returnFocus: HTMLElement | null = null;
  /** The reader's last press inside this section: with nothing focused, Ctrl+F belongs to the surface they were in. */
  let pressedInside = false;

  function clear(): void {
    query = '';
  }

  function onpointerdown(event: PointerEvent): void {
    pressedInside = !!root && event.target instanceof Node && root.contains(event.target);
  }

  function onkeydown(event: KeyboardEvent): void {
    // Another surface's find (the chat, a code block) has already claimed this press.
    if (event.defaultPrevented || !root || root.getClientRects().length === 0) return;
    const target = event.target instanceof Element ? event.target : null;
    const inside = !!target && root.contains(target);
    const nothingFocused = !target || target === document.body || target === document.documentElement;
    const find = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f';
    if (find && (inside || (nothingFocused && pressedInside))) {
      event.preventDefault();
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      input?.focus();
      input?.select();
      return;
    }
    // Escape clears what was typed and leaves the field; an empty field keeps the key (a dialog may want it).
    if (event.key === 'Escape' && !query && event.target !== input) return;
    if (event.key === 'Escape' && (event.target === input || (inside && query))) {
      query = '';
      input?.blur();
      if (event.target === input) event.stopPropagation();
      // The list is redrawn with every entry back: the focus goes back once the row the reader was on is the same node.
      const back = returnFocus;
      returnFocus = null;
      void tick().then(() => { if (back?.isConnected) back.focus(); });
    }
  }
</script>

<svelte:window onkeydown={onkeydown} onpointerdown={onpointerdown} />

<div class="mem-find" role="search">
  <Input bind:value={query} bind:el={input} type="text" {placeholder} aria-label={label} spellcheck={false} autocomplete="off" class="mem-find-input" />
  {#if query.trim()}
    <span class="mem-find-count ws-faint small" aria-live="polite">{shown} of {total}</span>
    <IconButton icon="x" label="Clear the find (Esc)" onclick={clear} />
  {/if}
</div>

<style>
  .mem-find { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .mem-find :global(.mem-find-input) { width: min(210px, 40vw); }
  .mem-find-count { white-space: nowrap; font-variant-numeric: tabular-nums; }
</style>
