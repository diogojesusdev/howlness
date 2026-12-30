<script lang="ts" generics="T">
/**
 * The floating bar over selected text, the same on every surface that can be quoted (the thread, an artifact, a file,
 * a check result, My Notes): `Quote` puts the passage in the quotes strip of the next message; `Quote with note` opens a
 * small box by the selection for what the user wants to say about it, and Enter puts the quote and its note in the strip
 * together. Nothing scrolls and the message box does not take the focus, so the reader stays where they were reading.
 *
 * `value` is whatever the surface needs to make the quote later (the text, its author and message); the bar keeps its
 * own copy while the note is written, because typing in the box clears the page selection the surface tracks.
 */
import type { Snippet } from 'svelte';
import { tick } from 'svelte';
import Button from '../ui/Button.svelte';
import Textarea from '../ui/Textarea.svelte';

type Point = { x: number; y: number; below?: number };

let {
  pos,
  value,
  onQuote,
  extra,
}: {
  /** Where the selection is: its centre and top edge (and bottom edge, for a selection near the top of the window). Null hides the bar. */
  pos: Point | null;
  value: T | null;
  /** Put the quote in the strip; `note` is empty for a plain quote. */
  onQuote: (value: T, note: string) => void;
  /** More buttons for the bar (the thread's "Quote in new side chat"). */
  extra?: Snippet;
} = $props();

const HIGHLIGHT = 'hl-quote-held';
let held = $state<{ value: T; pos: Point } | null>(null);
let note = $state('');
let box = $state<HTMLTextAreaElement | null>(null);
let panel = $state<HTMLElement | null>(null);
/** The bar's real width once laid out, so `placed` clamps it by its true size; 388 is a close first-frame guess. */
let barWidth = $state(0);
/** The selection a note was opened from: its page selection is gone, so the bar stays hidden until the surface reports a new one. */
let spent = $state.raw<Point | null>(null);

function mark(range: Range | null): void {
  const highlights = (globalThis.CSS as unknown as { highlights?: Map<string, unknown> } | undefined)?.highlights;
  const Make = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!highlights || !Make) return;
  if (range) highlights.set(HIGHLIGHT, new Make(range));
  else highlights.delete(HIGHLIGHT);
}

async function openNote(): Promise<void> {
  if (!pos || value === null) return;
  held = { value, pos: { ...pos } };
  spent = pos;
  note = '';
  // The box takes the focus and with it the page selection; the passage stays marked while the note is written.
  const selection = window.getSelection();
  mark(selection && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null);
  await tick();
  box?.focus();
}

function close(): void {
  held = null;
  note = '';
  mark(null);
}

function save(): void {
  if (!held) return;
  const { value: picked } = held;
  const text = note.trim();
  close();
  window.getSelection()?.removeAllRanges();
  onQuote(picked, text);
}

function quoteNow(): void {
  if (value !== null) onQuote(value, '');
}

function key(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    close();
  } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    save();
  }
}

/** A click elsewhere closes an empty note box; one with words in it waits for Enter or Escape. */
function outside(event: MouseEvent): void {
  if (!held || note.trim()) return;
  if (panel && event.composedPath().includes(panel)) return;
  close();
}

/** Above the selection, or under it when the window has no room above; never past the window's sides. */
function placed(point: Point, width: number): string {
  const half = Math.min(width, window.innerWidth - 16) / 2;
  const x = Math.max(8 + half, Math.min(point.x, window.innerWidth - 8 - half));
  if (point.y < 160 && point.below !== undefined) return `left:${x}px; top:${point.below + 6}px; transform: translate(-50%, 0)`;
  return `left:${x}px; top:${point.y}px`;
}

$effect(() => () => mark(null));
</script>

<svelte:window onmousedown={outside} />

{#if held}
  <div class="hl-qsel-note" role="dialog" aria-label="Note on the quote" bind:this={panel} style={placed(held.pos, 380)}>
    <Textarea class="hl-qsel-box" autosize minRows={2} maxRows={8} bind:el={box} bind:value={note}
      placeholder="Your note on this quote" aria-label="Your note on this quote" onkeydown={key} />
    <div class="hl-qsel-foot">
      <span class="hl-qsel-hint"><span>Enter adds it ·</span> <span>Shift+Enter new line ·</span> <span>Esc cancels</span></span>
      <Button size="sm" variant="primary" action="quote" onclick={save}>Quote with note</Button>
    </div>
  </div>
{:else if pos && pos !== spent && value !== null}
  <div class="hl-qsel-bar" bind:clientWidth={barWidth} style={placed(pos, barWidth || 388)}>
    <Button size="sm" action="quote" title="Quote the selected text in your next message"
      onmousedown={(event: MouseEvent) => event.preventDefault()} onclick={quoteNow}>Quote</Button>
    <Button size="sm" action="quote" title="Quote the selected text and add a note on what you want to say about it"
      onmousedown={(event: MouseEvent) => event.preventDefault()} onclick={() => void openNote()}>Quote with note</Button>
    {@render extra?.()}
  </div>
{/if}

<style>
  .hl-qsel-bar, .hl-qsel-note {
    position: fixed; z-index: var(--layer-popup); transform: translate(-50%, -100%);
  }
  .hl-qsel-bar {
    display: inline-flex; flex-wrap: wrap; justify-content: center; align-items: stretch; gap: 4px;
    width: max-content; max-width: calc(100vw - 16px); white-space: nowrap;
  }
  .hl-qsel-bar :global(.ws-btn-tiny) {
    background: var(--surface-highlight); color: var(--accent); border-color: var(--primary); box-shadow: var(--shadow-pop);
  }
  .hl-qsel-note {
    box-sizing: border-box; width: min(380px, calc(100vw - 16px)); display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 8px;
    border: 1px solid var(--primary); background: var(--surface-raised); box-shadow: var(--shadow-pop);
  }
  .hl-qsel-note :global(.hl-qsel-box) { box-sizing: border-box; width: 100%; font-size: var(--type-control); }
  .hl-qsel-foot { display: flex; align-items: flex-end; justify-content: space-between; gap: 8px; }
  .hl-qsel-foot :global(.ws-btn) { flex: none; }
  .hl-qsel-hint { color: var(--muted); font-size: var(--type-hint); min-width: 0; }
  .hl-qsel-hint > span { white-space: nowrap; }
  :global(::highlight(hl-quote-held)) { background-color: color-mix(in srgb, var(--primary) 35%, transparent); }
</style>
