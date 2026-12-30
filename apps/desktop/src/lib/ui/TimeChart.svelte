<script lang="ts">
/**
 * Bars over time with a span the user picks on them: a click takes one bar, a drag several, the arrow keys do the same
 * (Shift extends, Enter zooms in, Escape clears). A line per bar can mark another period to compare with, and `highlight`
 * shows one row's share of each bar while the user points at that row.
 */
import { moveBars } from './timeChart';

export interface TimeBar {
  value: number;
  /** Under the bar; '' leaves it out, so a dense axis stays readable. */
  axis: string;
  /** The same bar of the period before. */
  before?: number;
}

let { bars, selected = null, onselect, onzoom, highlight = null, format, describe, label, peak, start = null, class: extra = '' }: {
  bars: readonly TimeBar[];
  /** First and last picked bar, both included. */
  selected?: readonly [number, number] | null;
  onselect: (next: readonly [number, number] | null) => void;
  onzoom?: () => void;
  /** One value per bar, drawn over it. */
  highlight?: readonly number[] | null;
  format: (value: number) => string;
  /** The tip over a span: its first line is the title. */
  describe: (first: number, last: number) => string[];
  label: string;
  /** What the highest bar is about. */
  peak?: string | null;
  /** The bar where the data begins, with the words that say so. */
  start?: { bar: number; text: string } | null;
  class?: string;
} = $props();

let box = $state<HTMLElement | null>(null);
let width = $state(0);
let tipWidth = $state(0);
let over = $state<number | null>(null);
let drag = $state<{ from: number; to: number } | null>(null);

const max = $derived(Math.max(...bars.map((bar) => Math.max(bar.value, bar.before ?? 0)), 0));
const top = $derived(bars.reduce((best, bar, index) => (bar.value > (bars[best]?.value ?? 0) ? index : best), 0));
const picked = $derived(drag ? ([Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)] as const) : selected);
const height = (value: number): number => (max > 0 && value > 0 ? Math.max(1.5, (value / max) * 100) : 0);
const tip = $derived(over === null ? null : drag ? describe(picked![0], picked![1]) : describe(over, over));
const tipLeft = $derived.by(() => {
  if (over === null) return 0;
  const middle = ((over + 0.5) / bars.length) * width;
  return middle + tipWidth + 16 > width ? Math.max(0, middle - tipWidth - 12) : middle + 12;
});

function barAt(event: PointerEvent): number {
  const rect = box!.getBoundingClientRect();
  return Math.max(0, Math.min(bars.length - 1, Math.floor(((event.clientX - rect.left) / rect.width) * bars.length)));
}

function down(event: PointerEvent): void {
  if (event.button !== 0) return;
  over = barAt(event);
  drag = { from: over, to: over };
  box?.setPointerCapture(event.pointerId);
}

function move(event: PointerEvent): void {
  over = barAt(event);
  if (drag && drag.to !== over) drag = { from: drag.from, to: over };
}

function up(): void {
  const next = picked;
  if (!drag || !next) return;
  drag = null;
  // A second click on the one picked bar lets go of it.
  onselect(selected && next[0] === next[1] && selected[0] === next[0] && selected[1] === next[1] ? null : next);
}

function key(event: KeyboardEvent): void {
  if (event.key === 'Enter' && selected && onzoom) onzoom();
  else if (event.key === 'Escape' && selected) onselect(null);
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    onselect(moveBars(selected, event.key === 'ArrowRight' ? 1 : -1, event.shiftKey, bars.length));
  } else return;
  event.preventDefault();
  event.stopPropagation();
}
</script>

<div class={`hl-time ${extra}`.trim()}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div class="hl-time-bars" class:picking={!!picked} class:lit={!!highlight} bind:this={box} bind:clientWidth={width} tabindex="0" role="group"
    aria-label={`${label}. Arrow keys pick a bar, Shift extends, Enter zooms in, Escape clears.`}
    onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={() => (drag = null)}
    onpointerleave={() => { if (!drag) over = null; }} onkeydown={key}>
    {#each bars as bar, index (index)}
      <div class="hl-time-bar" class:in={!!picked && index >= picked[0] && index <= picked[1]}>
        <i style:height={`${height(bar.value)}%`}></i>
        {#if highlight}<b style:height={`${height(highlight[index] ?? 0)}%`}></b>{/if}
        {#if bar.before}<u style:bottom={`${(bar.before / max) * 100}%`}></u>{/if}
      </div>
    {/each}
    {#if peak && max > 0 && bars[top]!.value > 0}
      <span class="hl-time-peak" style:top={`${(1 - bars[top]!.value / max) * 100}%`}
        style:left={top > bars.length / 2 ? 'auto' : `${(top / bars.length) * 100}%`} style:right={top > bars.length / 2 ? `${((bars.length - 1 - top) / bars.length) * 100}%` : 'auto'}
      >{format(bars[top]!.value)} · {peak}</span>
    {/if}
    {#if start}<span class="hl-time-start" class:left={start.bar > bars.length / 2} style:left={`${(start.bar / bars.length) * 100}%`}><em>{start.text}</em></span>{/if}
    {#if tip}
      <div class="hl-time-tip" bind:clientWidth={tipWidth} style:left={`${tipLeft}px`}>{#each tip as line, index (index)}<span class:first={index === 0}>{line}</span>{/each}</div>
    {/if}
  </div>
  <div class="hl-time-axis" aria-hidden="true">{#each bars as bar, index (index)}<span>{bar.axis}</span>{/each}</div>
</div>
<span class="hl-time-live" aria-live="polite">{selected ? describe(selected[0], selected[1]).join(', ') : ''}</span>

<style>
  .hl-time { min-width: 0; user-select: none; }
  .hl-time-bars { position: relative; display: flex; gap: 3px; height: 168px; margin-top: 22px; cursor: crosshair; touch-action: pan-y; }
  .hl-time-bars:focus-visible { outline: 1px solid var(--primary); outline-offset: 3px; }
  .hl-time-bar { position: relative; flex: 1 1 0; min-width: 0; }
  .hl-time-bar i, .hl-time-bar b { position: absolute; inset: auto 0 0; background: color-mix(in srgb, var(--primary) 62%, transparent); }
  .hl-time-bar u { position: absolute; left: 0; right: 0; height: 2px; background: var(--muted); opacity: .65; }
  .hl-time-bar:hover { background: var(--fill); }
  .hl-time-bar.in { background: color-mix(in srgb, var(--primary) 12%, transparent); }
  .hl-time-bar.in i, .hl-time-bar b { background: var(--primary); }
  .picking .hl-time-bar:not(.in) i, .lit .hl-time-bar i, .lit .hl-time-bar.in i { background: color-mix(in srgb, var(--primary) 26%, transparent); }
  .hl-time-peak { position: absolute; margin-top: -20px; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-hint); color: var(--muted); pointer-events: none; }
  .hl-time-start { position: absolute; top: 0; bottom: 0; border-left: 1px dashed var(--border-strong); pointer-events: none; }
  .hl-time-start em { display: block; padding: 0 6px; font-style: normal; font-size: var(--type-hint); color: var(--faint); white-space: nowrap; }
  .hl-time-start.left em { transform: translateX(-100%); }
  .hl-time-tip { position: absolute; z-index: var(--layer-raised); top: 6px; display: grid; gap: 1px; max-width: 260px; padding: 6px 9px; background: var(--surface-raised); border: 1px solid var(--border); font-size: var(--type-hint); color: var(--muted); pointer-events: none; }
  .hl-time-tip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-time-tip .first { color: var(--text); font-weight: 600; }
  .hl-time-axis { display: flex; gap: 3px; height: 18px; margin-top: 5px; font-size: var(--type-hint); color: var(--faint); }
  .hl-time-axis span { flex: 1 1 0; min-width: 0; display: flex; justify-content: center; white-space: nowrap; }
  .hl-time-axis span:first-child { justify-content: flex-start; }
  .hl-time-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
