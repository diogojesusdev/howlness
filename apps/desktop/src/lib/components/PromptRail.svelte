<script lang="ts">
/**
 * Where your own prompts are in the thread, over the chat's right edge.
 *
 * A mark sits at its place in the thread (its offset ÷ the thread's height), not at its index, so a long session spreads
 * the marks over the rail and the shape of the rail says where the prompts are. With room, a mark is the numbered
 * square; as prompts get closer the squares become ticks without numbers (the number and the prompt show on hover),
 * and marks that would touch merge into one tick for the range. The rail keeps an inset at both ends, so a mark is
 * never clipped, and the active one is a numbered square drawn over the ticks.
 */
let { marks, offsets, content, active, onJump }: {
  marks: Array<{ id: string; label: string }>;
  /** Each mark's offset from the top of the thread, in px; empty while the thread has not been measured. */
  offsets: number[];
  /** The thread's full height in px: the marks are placed by offset ÷ content. */
  content: number;
  active: number;
  onJump: (id: string) => void;
} = $props();

/** Space kept free above the first mark's box and below the last, so neither is ever clipped. */
const INSET = 9;
/** A numbered square is 20px tall: its centre has to stay half of that (and more, on hover) inside the inset. */
const HALF_SQUARE = 10;
/** Two numbered squares need this much pitch; with less, the marks become ticks. */
const SQUARE_PITCH = 26;
/** Ticks sit 8px high: closer than this and two of them would touch, so they merge into one mark for the range. */
const TICK_PITCH = 10;

let rail = $state<HTMLDivElement | undefined>();
let height = $state(0);

$effect(() => {
  // The rail is as tall as the thread's window; the marks are placed against it, so follow a resize of it.
  const node = rail;
  if (!node) return;
  const measure = () => (height = node.clientHeight);
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  return () => observer.disconnect();
});

/** One button: a single prompt, or a range of them that would have overlapped. */
type Entry = {
  /** The marks it stands for, in thread order; a click jumps to the first of them. */
  indexes: number[];
  /** Its centre, in px from the top of the rail. */
  top: number;
  /** Drawn as a numbered square (there is room, or it is the active mark); otherwise as a tick. */
  square: boolean;
};

const entries = $derived.by(() => {
  const total = marks.length;
  const edge = INSET + HALF_SQUARE;
  if (total === 0 || height < edge * 2 + TICK_PITCH) return [] as Entry[];
  const span = height - edge * 2;
  const tops = marks.map((_, index) => {
    const offset = offsets[index];
    const ratio = content > 0 && offsets.length === total && Number.isFinite(offset)
      ? offset / content
      // Not measured yet (the first frame of a session): spread them evenly rather than stack them at the top.
      : total === 1 ? 0 : index / (total - 1);
    return edge + Math.min(1, Math.max(0, ratio)) * span;
  });
  // A mark keeps its square while both its neighbours leave room for one; the ones squeezed together become ticks.
  const room = (index: number) => Math.min(
    index > 0 ? tops[index] - tops[index - 1] : Infinity,
    index < total - 1 ? tops[index + 1] - tops[index] : Infinity);
  const out: Entry[] = [];
  for (let index = 0; index < total; index += 1) {
    const last = out.at(-1);
    // The active mark is never merged: its own number, prompt and click target stay its own. It may sit over the ticks
    // of its neighbours, which is the point of drawing it last.
    const activeHere = index === active;
    if (!activeHere && last && !(last.indexes[0] === active) && tops[index] - last.top < TICK_PITCH) {
      last.indexes.push(index);
      continue;
    }
    out.push({ indexes: [index], top: tops[index], square: activeHere || room(index) >= SQUARE_PITCH });
  }
  return out;
});

const label = (index: number) => `Prompt ${index + 1} of ${marks.length}: ${marks[index].label}`;
</script>

<div class="ws-prompt-rail" role="group" aria-label="Jump to a prompt" bind:this={rail}>
  {#each entries as entry (entry.indexes[0])}
    {@const first = entry.indexes[0]}
    {@const last = entry.indexes[entry.indexes.length - 1]}
    {@const range = entry.indexes.length > 1}
    {@const isActive = first === active}
    <button type="button" class="ws-prompt-mark"
      class:on={isActive}
      class:square={entry.square}
      class:tick={!entry.square}
      class:range={range}
      style={`top:${Math.round(entry.top)}px`}
      aria-current={isActive ? 'true' : undefined}
      aria-label={range
        ? `Prompts ${first + 1} to ${last + 1} of ${marks.length}: ${entry.indexes.map((index) => marks[index].label).join(' · ')}`
        : label(first)}
      onclick={() => onJump(marks[first].id)}>
      {#if entry.square}
        <span class="ws-prompt-num" aria-hidden="true">{first + 1}</span>
      {:else}
        <span class="ws-prompt-tick" aria-hidden="true"></span>
        <span class="ws-prompt-num" aria-hidden="true">{range ? entry.indexes.length : first + 1}</span>
      {/if}
      <span class="ws-prompt-tip" aria-hidden="true">
        {range ? `${entry.indexes.length} prompts here · ${entry.indexes.map((index) => marks[index].label).join(' · ')}` : marks[first].label}
      </span>
    </button>
  {/each}
</div>
