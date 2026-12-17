<script lang="ts">
import { laneHue, STATE_WORD, TRUNK_HUE, type ChangeGraph, type GraphNode } from './changeGraph';

/**
 * The drawing of the change graph: the trunk (Propose, Review) on top, one branch per code repo forking from it, every
 * branch with the same dots in the same columns, all merging back into Sync and Archive on the right. Lines and dots
 * are SVG; each dot and its label is one button laid over it, so the whole step is the click target and the label can
 * be cut with an ellipsis like everywhere else. Picking a dot selects it (an amber square, like a selected row); what
 * it offers is drawn by the parent under the graph.
 *
 * It uses the width it gets: the columns shrink down to a minimum, and below that the graph alone scrolls sideways
 * rather than dropping dots or wrapping labels.
 */
let { graph, selected, onPick }: { graph: ChangeGraph; selected: string | null; onPick: (node: GraphNode) => void } = $props();

let width = $state(0);

/** Propose's label starts at its dot and Archive's ends at it, so the edges need little room. */
const PAD = 10;
/** Propose (its label starting at the dot) and Review stand side by side with their whole names: never closer. */
const START_MIN = 50;
/** Sync and Archive (its label ending at the dot), likewise. */
const END_MIN = 42;
/** The elbow between where a branch leaves the trunk and its first dot. */
const ELBOW = 18;
/** Below this two neighbouring labels ("Specs", "Commit") would touch, and the drawing scrolls instead. */
const MIN_GAP = 35;
const MAX_GAP = 56;
const TRUNK_Y = 30;
const FIRST_LANE = 80;
/** A branch: its name above the line, the dots, their labels under it. */
const LANE_GAP = 54;
const STEPS = 8;
/** The Link column: links between branches are drawn beside it. */
const REPO_LINK = 5;
/** Branches leave the trunk (and rise back into it) this far apart, for up to this many of them. */
const BUS = 4;
const BUS_MAX = 3;

const bus = $derived(BUS * Math.min(Math.max(graph.lanes.length - 1, 0), BUS_MAX - 1));
/** From the last dot to Sync: room for each branch's rounded turn up, beside the one before it. */
const toSync = $derived(16 + bus);
const gap = $derived.by(() => {
  const fixed = 2 * PAD + START_MIN + END_MIN + bus + ELBOW + toSync;
  return Math.max(MIN_GAP, Math.min(MAX_GAP, Math.floor((width - fixed) / (STEPS - 1))));
});
const x = $derived.by(() => {
  const propose = PAD;
  const review = PAD + Math.max(START_MIN, Math.round(gap * 0.85));
  const first = review + bus + ELBOW;
  // The repo's name is written above its branch, from just before its first dot.
  const name = first - 8;
  const dots = Array.from({ length: STEPS }, (_, index) => first + index * gap);
  // Sync sits just past the last column, so the branches rise into it beside the Merge dots, not through them.
  const sync = dots[STEPS - 1]! + toSync;
  const archive = sync + Math.max(END_MIN, Math.round(gap * 0.85));
  return { propose, review, name, first, dots, sync, archive, total: archive + PAD };
});
/** Where branch `index` leaves the trunk, and where it rises back into Sync. */
const leave = (index: number) => x.review + BUS * Math.min(index, BUS_MAX - 1);
const rise = (index: number) => x.sync - BUS * Math.min(index, BUS_MAX - 1);
const laneY = (index: number) => FIRST_LANE + index * LANE_GAP;
const height = $derived(graph.lanes.length ? laneY(graph.lanes.length - 1) + 34 : TRUNK_Y + 44);
const hue = laneHue;

/** Up to where a branch has happened: solid to its last dot that is not `todo`, dashed after. */
const reached = (nodes: GraphNode[]) => nodes.reduce((last, item, index) => (item.state === 'todo' ? last : index), -1);

const trunkDone = $derived(graph.start.every((item) => item.state === 'done'));

/** The links between branches, each on its own vertical beside the Link column. */
const links = $derived.by(() => {
  const out: Array<{ x: number; from: number; to: number }> = [];
  const linkX = x.dots[REPO_LINK]!;
  graph.lanes.forEach((lane, index) => {
    for (const target of lane.linkedTo) {
      const other = graph.lanes.findIndex((item) => item.name === target);
      if (other < 0) continue;
      out.push({ x: linkX + 15 + out.length * 5, from: laneY(index), to: laneY(other) });
    }
  });
  return out;
});

type Placed = { node: GraphNode; cx: number; cy: number; above: boolean; hue: string };
const placed = $derived.by(() => {
  const out: Placed[] = [
    { node: graph.start[0]!, cx: x.propose, cy: TRUNK_Y, above: true, hue: TRUNK_HUE },
    { node: graph.start[1]!, cx: x.review, cy: TRUNK_Y, above: true, hue: TRUNK_HUE },
    { node: graph.end[0]!, cx: x.sync, cy: TRUNK_Y, above: true, hue: TRUNK_HUE },
    { node: graph.end[1]!, cx: x.archive, cy: TRUNK_Y, above: true, hue: TRUNK_HUE },
  ];
  graph.lanes.forEach((lane, index) => lane.nodes.forEach((item, step) => out.push({ node: item, cx: x.dots[step]!, cy: laneY(index), above: false, hue: hue(index) })));
  return out;
});

const tipOf = (item: GraphNode) => `${item.label}: ${STATE_WORD[item.state]}${item.badge ? ` · ${item.badge.tip}` : ''}`;
</script>

<div class="cg-scroll" bind:clientWidth={width}>
  <div class="cg-canvas" style:width={`${x.total}px`} style:height={`${height}px`}>
    <svg width={x.total} height={height} aria-hidden="true">
      <!-- The trunk: done up to Review, then the long dashed way to Sync and Archive above the branches. -->
      <path class="cg-line" class:cg-todo={!trunkDone} d={`M${x.propose} ${TRUNK_Y}H${x.review}`} style:stroke="var(--primary)" />
      <path class="cg-line cg-todo" d={`M${x.review} ${TRUNK_Y}H${x.archive}`} style:stroke="var(--primary)" />
      {#each graph.lanes as lane, index (lane.name)}
        {@const y = laneY(index)}
        {@const last = reached(lane.nodes)}
        {@const solidTo = last < 0 ? x.name : x.dots[last]!}
        <!-- A branch leaves the trunk at Review going down, then runs right: each on its own line, a little right of the
             one above, so neither the branches nor the repo names beside them ever cross. It rises into Sync the same way. -->
        {@const out = leave(index)}
        {@const back = rise(index)}
        <path class="cg-line" d={`M${out} ${TRUNK_Y}V${y - 8}Q${out} ${y} ${out + 8} ${y}H${Math.max(solidTo, out + 8)}`} style:stroke={hue(index)} />
        <path class="cg-line cg-todo" d={`M${Math.max(solidTo, out + 8)} ${y}H${back - 8}Q${back} ${y} ${back} ${y - 8}V${TRUNK_Y}`} style:stroke={hue(index)} />
      {/each}
      {#each links as link, index (index)}
        <path class="cg-link" d={`M${link.x} ${link.from}V${link.to}`} />
        <circle class="cg-link-end" cx={link.x} cy={link.from} r="2.5" />
        <circle class="cg-link-end" cx={link.x} cy={link.to} r="2.5" />
      {/each}
      {#each placed as item (item.node.id)}
        {#if item.node.running}<circle class="cg-pulse" cx={item.cx} cy={item.cy} r="10" />{/if}
        <circle class={`cg-dot ${item.node.state}`} cx={item.cx} cy={item.cy} r={item.node.state === 'current' || item.node.state === 'needs' ? 6.5 : 6} style:--hue={item.hue} />
        {#if selected === item.node.id}<rect class="cg-sel" x={item.cx - 11} y={item.cy - 11} width="22" height="22" />{/if}
      {/each}
    </svg>
    {#each graph.lanes as lane, index (lane.name)}
      <span class="cg-lane" style:left={`${x.name}px`} style:top={`${laneY(index) - 27}px`} style:max-width={`${x.dots[STEPS - 1]! - x.name}px`} style:color={hue(index)} data-tip={lane.name}>{lane.name}</span>
    {/each}
    {#each placed as item (item.node.id)}
      {@const edge = item.node.id === graph.start[0]?.id ? 'start' : item.node.id === graph.end[1]?.id ? 'end' : ''}
      {@const span = edge === 'start' ? START_MIN : edge === 'end' ? END_MIN : gap}
      <button type="button" class={`cg-step ${item.node.state} ${edge}`} class:above={item.above} aria-pressed={selected === item.node.id}
        style:left={`${edge === 'start' ? item.cx - 10 : edge === 'end' ? item.cx + 10 - span : item.cx - span / 2}px`}
        style:top={`${item.above ? item.cy - 26 : item.cy - 10}px`} style:width={`${span}px`}
        aria-label={tipOf(item.node)} data-tip={tipOf(item.node)} onclick={() => onPick(item.node)}>
        <span class="cg-label">{item.node.label}</span>
      </button>
      {#if item.node.badge}
        <!-- Just after the dot, above the line: the step's label is under it, the repo's name higher up. -->
        <span class={`cg-badge ${item.node.badge.tone}`} style:left={`${item.cx + 7}px`} style:top={`${item.cy - 13}px`} aria-hidden="true">{item.node.badge.text}</span>
      {/if}
    {/each}
  </div>
</div>

<style>
  /* Only the drawing scrolls sideways, and only when the panel is narrower than its smallest columns. */
  .cg-scroll { overflow-x: auto; overflow-y: hidden; min-width: 0; }
  .cg-canvas { position: relative; }
  svg { position: absolute; inset: 0; overflow: visible; }
  .cg-line { fill: none; stroke-width: 2.5; }
  .cg-line.cg-todo { stroke-width: 1.5; stroke-dasharray: 4 4; opacity: .45; }
  .cg-link { fill: none; stroke: var(--info); stroke-width: 1.5; stroke-dasharray: 2 3; }
  .cg-link-end { fill: var(--info); }
  .cg-dot { fill: var(--bg); stroke: var(--border-strong); stroke-width: 1.5; }
  .cg-dot.done { fill: var(--hue); stroke: var(--hue); }
  .cg-dot.current { stroke: var(--accent); stroke-width: 2.5; }
  .cg-dot.stale { stroke: var(--warn); stroke-width: 2; stroke-dasharray: 2.5 2; }
  .cg-dot.failed { fill: var(--error-bright); stroke: var(--error-bright); }
  .cg-dot.needs { stroke: var(--warn); stroke-width: 2.5; fill: color-mix(in srgb, var(--warn) 25%, var(--bg)); }
  .cg-sel { fill: none; stroke: var(--primary); stroke-width: 1.5; }
  /* Motion means working: only a dot whose session runs now breathes. */
  .cg-pulse { fill: none; stroke: var(--accent); stroke-width: 1.5; opacity: 0; }
  @media (prefers-reduced-motion: no-preference) {
    .cg-pulse { animation: cg-breathe 2.4s ease-in-out infinite; }
  }
  @keyframes cg-breathe { 0%, 100% { opacity: 0; } 50% { opacity: .55; } }

  .cg-lane { position: absolute; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; font-weight: 600; line-height: 14px; }
  /* A step is its dot and its label: one button, the label under the dot (above it on the trunk). */
  .cg-step { position: absolute; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; height: 36px; padding: 0; border: 0; background: transparent; color: var(--muted); font: inherit; cursor: pointer; }
  .cg-step.above { justify-content: flex-start; }
  .cg-step:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  /* A label may reach a little into its neighbours' room (their names are shorter) before it is cut. */
  .cg-label { max-width: calc(100% + 8px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.625rem; line-height: 14px; padding: 0 1px; }
  /* The first and last dot of the trunk sit at the edges: their labels start (end) at the dot instead of centring. */
  .cg-step.start { align-items: flex-start; }
  .cg-step.end { align-items: flex-end; }
  /* The trunk's middle dots stand apart: their labels may use the room around them. */
  .cg-step.above:not(.start):not(.end) .cg-label { max-width: none; overflow: visible; }
  .cg-step:hover .cg-label { color: var(--text); }
  .cg-step.todo .cg-label { color: var(--faint); }
  .cg-step.done .cg-label { color: var(--text); }
  .cg-step.current .cg-label { color: var(--accent); }
  .cg-step.stale .cg-label, .cg-step.needs .cg-label { color: var(--warn); }
  .cg-step.failed .cg-label { color: var(--error-bright); }
  .cg-step[aria-pressed="true"] .cg-label { color: var(--primary-text); }
  .cg-badge { position: absolute; pointer-events: none; font-size: 0.625rem; font-weight: 700; line-height: 12px; white-space: nowrap; }
  .cg-badge.warn { color: var(--warn); }
  .cg-badge.error { color: var(--error-bright); }
  .cg-badge.accent { color: var(--accent); }
  .cg-badge.ok { color: var(--ok); }
</style>
