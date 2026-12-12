<script lang="ts">
/**
 * Where your own prompts are in the thread: a ruler in the chat's right gutter.
 *
 * A mark sits at its place in the thread (offset ÷ the thread's height) on a hairline track, so a long session spreads
 * its prompts down the rail and the shape of the rail says where they are. The soft band on the track is the part of
 * the thread on screen right now, which is also what makes the marks read as a map rather than as scattered dots.
 *
 * One prompt is one square on the wire. Prompts too close together to draw apart share one wider bar for the range (its
 * tooltip lists them, its click jumps to the first of them). The prompt the reader is on is the only numbered mark: a
 * square in the accent colour, drawn over the others. A mark shows its number on hover and on keyboard focus, and every
 * mark keeps the whole lane as its target with its prompt in the tooltip and aria-label.
 */
let { marks, offsets, content, active, scrollTop = 0, view = 0, onJump }: {
  marks: Array<{ id: string; label: string }>;
  /** Each mark's offset from the top of the thread, in px; empty while the thread has not been measured. */
  offsets: number[];
  /** The thread's full height in px: the marks are placed by offset ÷ content. */
  content: number;
  active: number;
  /** The thread's scroll offset and visible height: where the band of what is on screen goes. */
  scrollTop?: number;
  view?: number;
  onJump: (id: string) => void;
} = $props();

/** Space kept free above the first mark and below the last, so neither is ever clipped. */
const INSET = 9;
/** Two marks closer than this would touch, so they merge into one mark for the range. */
const MARK_PITCH = 10;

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

/** One button: a single prompt, or a range of them too close together to draw apart. */
type Entry = {
  /** The marks it stands for, in thread order; a click jumps to the first of them. */
  indexes: number[];
  /** Its centre, in px from the top of the rail. */
  top: number;
  /** The reader is at this prompt: it keeps its number and the accent colour. */
  active: boolean;
};

const span = $derived(Math.max(0, height - INSET * 2));

const entries = $derived.by(() => {
  const total = marks.length;
  if (total === 0 || height < INSET * 2 + MARK_PITCH) return [] as Entry[];
  const tops = marks.map((_, index) => {
    const offset = offsets[index];
    const ratio = content > 0 && offsets.length === total && Number.isFinite(offset)
      ? offset / content
      // Not measured yet (the first frame of a session): spread them evenly rather than stack them at the top.
      : total === 1 ? 0 : index / (total - 1);
    return INSET + Math.min(1, Math.max(0, ratio)) * span;
  });
  const out: Entry[] = [];
  for (let index = 0; index < total; index += 1) {
    const last = out.at(-1);
    // The active prompt is never merged into a range: its own number, prompt and click target stay its own.
    const activeHere = index === active;
    if (!activeHere && last && !last.active && tops[index] - last.top < MARK_PITCH) {
      last.indexes.push(index);
      continue;
    }
    out.push({ indexes: [index], top: tops[index], active: activeHere });
  }
  return out;
});

/** The band of the track the chat is showing: the reader's place in the thread, in the same coordinates as the marks. */
const band = $derived.by(() => {
  if (content <= 0 || view <= 0 || height <= INSET * 2) return null;
  const size = Math.max(14, (view / content) * span);
  const top = INSET + Math.min(Math.max(0, scrollTop), content) / content * span;
  return { top: Math.min(top, height - INSET - size), height: size };
});

const label = (index: number) => `Prompt ${index + 1} of ${marks.length}: ${marks[index].label}`;
</script>

<div class="ws-prompt-rail" role="group" aria-label="Jump to a prompt" bind:this={rail}>
  <div class="ws-prompt-track" aria-hidden="true"></div>
  {#if band}<div class="ws-prompt-view" style={`top:${Math.round(band.top)}px;height:${Math.round(band.height)}px`} aria-hidden="true"></div>{/if}
  {#each entries as entry (entry.indexes[0])}
    {@const first = entry.indexes[0]}
    {@const last = entry.indexes[entry.indexes.length - 1]}
    {@const range = entry.indexes.length > 1}
    <button type="button" class="ws-prompt-mark"
        class:on={entry.active}
        class:range={range}
        style={`top:${Math.round(entry.top)}px`}
        aria-current={entry.active ? 'true' : undefined}
        aria-label={range
          ? `Prompts ${first + 1} to ${last + 1} of ${marks.length}: ${entry.indexes.slice(0, 3).map((index) => marks[index].label).join(' · ')}${entry.indexes.length > 3 ? ` and ${entry.indexes.length - 3} more` : ''}`
          : label(first)}
        onclick={() => onJump(marks[first].id)}>
        <span class="ws-prompt-tick" aria-hidden="true"></span>
        <span class="ws-prompt-num" aria-hidden="true">{first + 1}</span>
        <span class="ws-prompt-tip" aria-hidden="true">
          {range
            ? `${entry.indexes.length} prompts here · ${entry.indexes.map((index) => marks[index].label).join(' · ')}`
            : `${first + 1} · ${marks[first].label}`}
        </span>
      </button>
  {/each}
</div>

