<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import { APPLY_NODE_ID, graphLaneHue, LINK_ENV_LABEL, LINK_ENV_ORDER, linkHalfTone, linkStateWord, nodeTip, repoId, REPO_STEPS, SPECS_NODE_ID, stateWord, TRACK_ID, type ChangeGraph, type GraphLane, type GraphNode } from './changeGraph';
import { linkAimsOf, linkDotId, linkDotOf, linkDragHint, linkMissingOf, type LinkDot, type LinkDotRef } from './linkFlow';
import { BAND_ABOVE, BAND_BELOW, BIG_SPAN, BUS, BUS_MAX, DETAIL_TOP, END_MIN, ENV_ROWS, HEAD_ABOVE, HEAD_LANE_FIRST, HEAD_LANE_GAP, LINK_HALF, LINK_OUTLINE, LINK_PILL_H, LINK_PILL_W, LINK_W, PAD, PLAIN_BAND_ABOVE, PLAIN_LANE_FIRST, PLAIN_LANE_GAP, REPO_LINK, SPECS_BAND_ABOVE, SPECS_HEAD_ABOVE, START_MIN, STEPS, TRUNK_Y, graphColumns, linkHitBox, linkRoute, outlinePath } from './graphGeometry';

/**
 * The drawing of the change graph: the trunk (Propose, Review) on top, one branch per code repo forking from it, every
 * branch with the same dots in the same columns and ending at its Merge step; Sync and Archive sit at the right end of
 * the trunk (a related pull request still draws its own thin lane rising into Sync). Lines and dots
 * are SVG; each dot and its label is one button laid over it, so the whole step is the click target and the label can
 * be cut with an ellipsis like everywhere else. A repo's name, the line drawn between two linked branches and a related
 * pull request can be picked too. A picked step gets a larger dot with a soft primary halo, and its sibling steps in
 * the same lane dim slightly until picked or hovered; a picked link keeps its quiet outline, and a dashed guide runs
 * down to the bottom of the drawing. `anchor` says where the pick is across, so the step panel can point at it.
 *
 * Each repo's Code row, branch, and steps share a softly tinted, hue-edged band, so a lane reads as one repo's
 * cluster rather than a line of dots below a heading. The trunk stays outside the bands. It uses the width it gets:
 * the columns shrink down to a minimum, and below that the graph alone scrolls sideways rather than dropping dots or
 * wrapping labels. Its scroll viewport is capped to the side panel's visible height, so at any window size or zoom the
 * drawing scrolls inside itself (both axes, scrollbars in reach) instead of being cut off at the panel's edges.
 */
let { graph, selected, active = null, onPick, labelOf = null, anchor = $bindable(null), laneHead = null, lanesWithEnv = false, openDetails = {}, laneDetail = null, openTrunk = null, trunkDetail = null, linkDots = [], linkLine = null, linkRunning = false, linkConfirm = null, linkPopover = null, onLinkConfirm = null }: {
  graph: ChangeGraph;
  /** Every picked item, across the lanes and the trunk: each one is highlighted where it is drawn. */
  selected: ReadonlySet<string>;
  /** The item picked last: the guide line and the panel pointer follow it. */
  active?: string | null;
  onPick: (id: string) => void;
  /** A branch's name as the Code rows write it; the full name stays in its tooltip. */
  labelOf?: ((name: string) => string) | null;
  /** Where the picked item is across the panel (px from the drawing's left edge, after any sideways scroll). */
  anchor?: number | null;
  /** The repo's own Code row, drawn above its branch; archived changes fall back to the bare lane name. */
  laneHead?: Snippet<[{ lane: GraphLane; index: number }]> | null;
  /** Every lane head also carries the repo's Local env and K8s env rows under its line, so a lane runs taller. */
  lanesWithEnv?: boolean;
  /** The step whose detail is open inside each lane, by lane name: the lane's band and the lanes below it make room. */
  openDetails?: Readonly<Record<string, string>>;
  /** The detail of a lane's open step, drawn inside that lane's band under its steps. */
  laneDetail?: Snippet<[{ lane: GraphLane; index: number; id: string }]> | null;
  /** The trunk step (Propose, Review, Sync, Archive) whose detail is open under the trunk's line. */
  openTrunk?: string | null;
  /** The detail of that trunk step, drawn above the first lane (the lanes move down by its height). */
  trunkDetail?: Snippet<[{ id: string }]> | null;
  /** Every Link half that has a service to link: its environment's links target the other lanes' dots in the same list. */
  linkDots?: readonly LinkDot[];
  /** The pair the preview line joins while the confirm popover is open, or while its session starts. */
  linkLine?: { from: LinkDotRef; to: LinkDotRef } | null;
  /** That pair is being started now: the preview line and the source dot show it is working. */
  linkRunning?: boolean;
  /** The pair whose confirm popover is open, drawn at the source dot. */
  linkConfirm?: { from: LinkDotRef; to: LinkDotRef } | null;
  /** What the confirm popover holds (the column's kit form), drawn at the source dot. */
  linkPopover?: Snippet<[{ from: LinkDotRef; to: LinkDotRef }]> | null;
  /** A drag from one Link half was dropped on a target dot: open the confirm popover for (source, target). */
  onLinkConfirm?: ((from: LinkDotRef, to: LinkDotRef) => void) | null;
} = $props();

const laneLabel = (name: string): string => labelOf?.(name) ?? name;

let width = $state(0);
let scrolled = $state(0);
let scroller = $state<HTMLDivElement | null>(null);
/** The visible height of the side panel's scroll pane: the drawing's own viewport never grows taller than it. */
let viewportHeight = $state(0);
$effect(() => {
  const node = scroller;
  const pane = node?.closest<HTMLElement>('.tp-pane');
  if (!node || !pane) return;
  const measure = () => {
    const height = Math.round(pane.clientHeight);
    if (height > 0) viewportHeight = height;
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(pane);
  return () => observer.disconnect();
});
/** The step under the pointer or keyboard focus, so a dimmed sibling dot comes back to full strength with its label. */
let hovered = $state<string | null>(null);

const envRows = $derived(!!laneHead && lanesWithEnv);
/** The env rows a lane's head carries: the specs lane is no repo with services, so its head is the one row. */
const envRowsOf = (index: number): number => (envRows && graph.lanes[index]?.kind !== 'specs' ? ENV_ROWS : 0);
/**
 * The links drawn between branches, one per lane pair and environment. Each is one straight line from the centre of its
 * environment's half on one lane to the centre of the same half on the other; it may cross lanes, heads and labels.
 */
const linkSpans = $derived.by(() => {
  const out: Array<{ id: string; tip: string; state: GraphNode['state']; fromLane: number; toLane: number; env: 'local' | 'k8s' }> = [];
  graph.lanes.forEach((lane, index) => {
    for (const link of lane.links) {
      const other = graph.lanes.findIndex((item) => item.name === link.to);
      if (other < 0) continue;
      out.push({
        id: link.id,
        tip: `${laneLabel(lane.name)} → ${laneLabel(link.to)} · ${LINK_ENV_LABEL[link.env]}: ${linkStateWord(link.state)}`,
        state: link.state, fromLane: index, toLane: other, env: link.env,
      });
    }
  });
  return out;
});
const geo = $derived(graphColumns({ width, laneCount: graph.lanes.length, laneHead: !!laneHead, envRows }));
const gap = $derived(geo.gap);
const x = $derived(geo.x);
/** Where branch `index` leaves the trunk; a related pull request rises back into Sync the same way. */
const leave = (index: number) => x.review + BUS * Math.min(index, BUS_MAX - 1);
const rise = (index: number) => x.sync - BUS * Math.min(index, BUS_MAX - 1);
const bandAboveOf = (index: number): number => {
  if (!laneHead) return PLAIN_BAND_ABOVE;
  return graph.lanes[index]?.kind === 'specs' ? SPECS_BAND_ABOVE : BAND_ABOVE + envRowsOf(index);
};
/** How much taller (or shorter) lane `index`'s band top sits above its branch than a bare repo head's does. */
const deltaOf = (index: number): number => bandAboveOf(index) - (laneHead ? BAND_ABOVE : PLAIN_BAND_ABOVE);
/**
 * The detail element of each lane with one open, and the height each reported: the lane grows by the detail's real
 * height (capped by its own max-height, which scrolls past it), so a one-line detail takes one line of room. The
 * observer's write waits for the next frame: the measurement moves the lanes below it, and notifying inside the same
 * frame would be a resize loop.
 */
const detailEls: Record<string, HTMLElement | undefined> = {};
let detailHeights = $state<Record<string, number>>({});
let measureFrame = 0;
/** Watches one lane's detail box (a Svelte action: mounted with it, gone with it). */
function trackDetail(node: HTMLElement, name: string) {
  detailEls[name] = node;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(measureFrame);
    measureFrame = requestAnimationFrame(() => {
      const next: Record<string, number> = {};
      for (const [key, el] of Object.entries(detailEls)) if (el) next[key] = Math.round(el.getBoundingClientRect().height);
      detailHeights = { ...detailHeights, ...next };
    });
  });
  observer.observe(node);
  return {
    destroy() {
      observer.disconnect();
      if (detailEls[name] === node) delete detailEls[name];
    },
  };
}
/** The key the trunk detail is tracked under (a lane name can never be it). */
const TRUNK_KEY = '\u0000trunk';
/** The trunk detail sits 53px down; the lanes start below it by its measured height (with room for the band's top). */
const TRUNK_TOP = 53;
const trunkExtra = $derived(openTrunk && trunkDetail ? Math.max(0, (detailHeights[TRUNK_KEY] ?? 52) - 4) + 14 : 0);
const firstLane = $derived((laneHead ? HEAD_LANE_FIRST : PLAIN_LANE_FIRST) + trunkExtra);
const laneGap = $derived(laneHead ? HEAD_LANE_GAP : PLAIN_LANE_GAP);
/** How far above the branch the head starts: its top, so its last row still ends just above the branch line. */
const headAboveOf = (index: number): number => (graph.lanes[index]?.kind === 'specs' ? SPECS_HEAD_ABOVE : HEAD_ABOVE + envRowsOf(index));
/** How much taller than its steps a lane with an open detail is: the detail sits under the lane's labels and 8px above the band's bottom. */
const extraOf = (index: number): number => {
  const lane = graph.lanes[index];
  if (!lane || !openDetails[lane.name]) return 0;
  const height = detailHeights[lane.name] ?? 52;
  return Math.max(0, DETAIL_TOP + height + 8 - BAND_BELOW);
};
/** A lane sits one lane gap below the one before it (plus its own env rows), and the room that one's open detail takes. */
const laneY = (index: number): number => {
  let y = firstLane + deltaOf(0);
  for (let step = 1; step <= index; step += 1) y += laneGap + deltaOf(step) + extraOf(step - 1);
  return y;
};
/** A band runs from just left of the fork to just past the last step's label, enclosing the repo's whole cluster. */
const bandLeft = $derived(geo.bandLeft);
const bandWidth = $derived(geo.bandWidth);
/**
 * With env rows the head fills the band's width, starting clear of the rightmost branch drop leg (so no leg cuts through
 * the repo name or its env rows) and ending inside the band, but never past what the panel can show unscrolled: in a
 * narrow panel its controls stay reachable without scrolling the drawing sideways (the steps still scroll, as they always
 * did). Its background matches the band, hiding the bus and branch lines behind it; link lines are drawn above it, so a
 * direct line may cross its rows.
 */
const headLeft = $derived(geo.headLeft);
const headWidth = $derived(geo.headWidth);
const selectedLane = $derived.by(() => {
  if (!selected.size) return -1;
  return graph.lanes.findIndex((lane) =>
    selected.has(repoId(lane.name))
    || lane.nodes.some((item) => selected.has(item.id))
    || lane.links.some((link) => selected.has(link.id)));
});
/** The bottom of a lane's band: its steps and the detail it has open. */
const laneBottom = (index: number): number => laneY(index) + BAND_BELOW + extraOf(index);
/** Related pull requests: a thin lane each under the branches, then a quiet way to track one more. */
const RELATED_GAP = 40;
/** What the related rows and the track row hang under: the last lane's band, or the trunk when there are no lanes. */
const baseBottom = $derived(graph.lanes.length ? laneBottom(graph.lanes.length - 1) : TRUNK_Y + 36 + trunkExtra);
const relatedY = (index: number) => baseBottom + 14 + index * RELATED_GAP;
/** The track row hangs just under the last band (or the last related row), not a lane gap below it. */
const trackY = $derived(graph.lanes.length || graph.related.length ? baseBottom + 8 + graph.related.length * RELATED_GAP : 0);
/** The track caption takes the drawing's width and wraps in a narrow one, so the canvas keeps room for every line. */
let trackHeight = $state(0);
function measureTrack(node: HTMLElement) {
  let frame = 0;
  const observer = new ResizeObserver(() => {
    // Measured after the resize notification: growing the canvas inside it would resize the drawing in the same frame.
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const next = Math.round(node.getBoundingClientRect().height);
      if (next !== trackHeight) trackHeight = next;
    });
  });
  observer.observe(node);
  return { destroy() { observer.disconnect(); cancelAnimationFrame(frame); } };
}
const trackRowHeight = $derived(Math.max(18, trackHeight + 1));
const heightBase = $derived(graph.lanes.length || graph.related.length ? trackY + trackRowHeight : TRUNK_Y + 36 + trunkExtra);
/** Room under the drawing for the confirm (or draft-runbook) popover while it is open, so the canvas never clips it. */
const linkConfirmMissing = $derived.by(() => {
  const pair = linkConfirm;
  return !!pair && linkMissingOf(pair.from, pair.to, linkDots).length > 0;
});
const height = $derived(heightBase + (linkConfirm ? (linkConfirmMissing ? 176 : 128) : 0));
const PR = REPO_STEPS.indexOf('PR');
const hue = (index: number): string => graphLaneHue(graph, index);

/** The column a lane's dot sits in: its step's column, or the Link column for both environment dots. */
const columnOf = (item: GraphNode): number => (item.linkEnv ? REPO_LINK : REPO_STEPS.indexOf(item.label as (typeof REPO_STEPS)[number]));

/** Up to where a branch has happened: solid to its last column that is not `todo`, dashed after. */
const reached = (nodes: GraphNode[]) => nodes.reduce((last, item) => (item.state === 'todo' ? last : Math.max(last, columnOf(item))), -1);

/** The first leg of the trunk is solid only when both Propose and Review are done; Update Specs sits on the second. */
const trunkDone = $derived(graph.start.filter((item) => item.id === 'trunk:Propose' || item.id === 'trunk:Review').every((item) => item.state === 'done'));

/** The links between branches: one straight line per lane pair and environment, from half centre to half centre. */
const links = $derived.by(() => {
  const lanesY = graph.lanes.map((_, index) => laneY(index));
  return linkSpans.map((span) => {
    const route = linkRoute(geo, span, span.env, lanesY);
    return {
      id: span.id, tip: span.tip, state: span.state, env: span.env, ...route,
      path: `M${route.from.x} ${route.from.y}L${route.to.x} ${route.to.y}`,
      outline: outlinePath(route.points, LINK_OUTLINE),
      hit: linkHitBox(route),
    };
  });
});

type Placed = { node: GraphNode; cx: number; cy: number; above: boolean; group: string; big?: boolean };
const placed = $derived.by(() => {
  const out: Placed[] = [
    { node: graph.start[0]!, cx: x.propose, cy: TRUNK_Y, above: true, group: 'trunk' },
    { node: graph.start[1]!, cx: x.review, cy: TRUNK_Y, above: true, group: 'trunk' },
    { node: graph.end[0]!, cx: x.sync, cy: TRUNK_Y, above: true, group: 'trunk' },
    { node: graph.end[1]!, cx: x.archive, cy: TRUNK_Y, above: true, group: 'trunk' },
  ];
  const apply = graph.start.find((item) => item.id === APPLY_NODE_ID);
  if (apply) out.push({ node: apply, cx: x.apply, cy: TRUNK_Y, above: true, group: 'trunk', big: true });
  const specs = graph.start.find((item) => item.id === SPECS_NODE_ID);
  if (specs) out.push({ node: specs, cx: x.specs, cy: TRUNK_Y, above: true, group: 'trunk', big: true });
  // A lane's two Link halves sit side by side in the Link column's pill, both at the branch line's height.
  graph.lanes.forEach((lane, index) => {
    const y = laneY(index);
    for (const item of lane.nodes) {
      const cx = item.linkEnv ? x.dots[REPO_LINK]! + LINK_HALF[item.linkEnv] : x.dots[columnOf(item)]!;
      out.push({ node: item, cx, cy: y, above: false, group: lane.name });
    }
  });
  return out;
});

/** A lane (or the trunk) with a picked step dims its other steps slightly, so the pick stands out. */
const dimmedGroups = $derived.by(() => {
  const groups = new Set<string>();
  for (const item of placed) if (selected.has(item.node.id)) groups.add(item.group);
  return groups;
});

/** Where one lane's Link half of an environment sits on the canvas (its half's centre, at the lane's height), or null. */
function dotPos(dot: LinkDotRef): { x: number; y: number } | null {
  const index = graph.lanes.findIndex((lane) => lane.name === dot.lane);
  if (index < 0) return null;
  return { x: x.dots[REPO_LINK]! + LINK_HALF[dot.env], y: laneY(index) };
}

/** The dot button pressed during a drag from a Link half, and where the pointer is while it moves. */
let drag = $state<{ dot: LinkDotRef; x: number; y: number; moved: boolean } | null>(null);
let dragPoint = $state<{ x: number; y: number } | null>(null);
let dragAim = $state<string | null>(null);
/** The gesture that just ended was a drag (not a click), so its click must not select the dot again. */
let dragged = false;
let canvas = $state<HTMLDivElement | null>(null);

/** Too small to be a drag: a click on the dot still selects it. */
const DRAG_PX = 5;

/** The Link halfs a source dot can be dropped on (same environment, another lane), or null when there is no other lane. */
function linkTargetsOfDot(source: LinkDotRef): ReadonlySet<string> | null {
  const targets = linkAimsOf(source, graph.lanes.filter((lane) => lane.kind === 'code').map((lane) => lane.name));
  return targets.length ? new Set(targets.map(linkDotId)) : null;
}

const hoveredLink = $derived(hovered ? linkDotOf(hovered) : null);
/** Targets lit while a Link half is hovered at rest, or while a drag from one is under way. */
const linkTargets = $derived(drag ? linkTargetsOfDot(drag.dot) : hoveredLink ? linkTargetsOfDot(hoveredLink) : null);
/** The half whose hover or drag lights the targets (its own half stays at full strength while the others dim). */
const linkSource = $derived(drag ? linkDotId(drag.dot) : hoveredLink ? linkDotId(hoveredLink) : null);

function linkClick(id: string): void {
  if (dragged) { dragged = false; return; }
  onPick(id);
}

function linkPointerDown(event: PointerEvent, dot: LinkDotRef): void {
  if (event.button !== 0 || !onLinkConfirm) return;
  drag = { dot, x: event.clientX, y: event.clientY, moved: false };
  dragged = false;
}

function windowPointerMove(event: PointerEvent): void {
  if (!drag) return;
  if (!drag.moved) {
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_PX) return;
    drag.moved = true;
  }
  const rect = canvas?.getBoundingClientRect();
  if (rect) dragPoint = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  const under = (event.target as Element | null)?.closest?.('.cg-link-dot')?.getAttribute('data-dot') ?? null;
  dragAim = under && linkTargets?.has(under) ? under : null;
}

function windowPointerUp(): void {
  const current = drag;
  drag = null;
  dragPoint = null;
  const aim = dragAim;
  dragAim = null;
  if (!current?.moved) return;
  // The click that follows this pointerup belongs to the drag, not to the dot.
  dragged = true;
  setTimeout(() => (dragged = false), 0);
  const target = aim ? linkDotOf(aim) : null;
  if (target) onLinkConfirm?.(current.dot, target);
}

/** The dashed preview line: while dragging, from the source dot to the target under the pointer or to the pointer itself;
 * otherwise the pair being confirmed or started. */
const preview = $derived.by(() => {
  const fromSource = drag?.moved ? drag.dot : linkLine?.from ?? null;
  if (!fromSource) return null;
  const from = dotPos(fromSource);
  if (!from) return null;
  if (drag?.moved) {
    const target = dragAim ? linkDotOf(dragAim) : null;
    if (target) {
      const to = dotPos(target);
      if (to) return { from, to };
    }
    return dragPoint ? { from, to: dragPoint } : null;
  }
  const to = linkLine ? dotPos(linkLine.to) : null;
  return to ? { from, to } : null;
});
/** Where the confirm popover hangs: under the source dot, kept inside the part of the drawing that is on screen. */
const popAt = $derived.by(() => {
  if (!linkConfirm) return null;
  const at = dotPos(linkConfirm.from);
  if (!at) return null;
  const popWidth = 236;
  const min = scrolled + 6;
  const max = scrolled + Math.max(popWidth, width) - popWidth - 6;
  return { left: Math.min(Math.max(at.x - 48, min), Math.max(min, max)), top: at.y + 14, width: popWidth };
});

/** What hovering a dot says; Apply also lists the code checks nested in it, one per line. */
/** Where the picked item is: the guide starts under it and the panel's pointer sits across from it. */
const point = $derived.by((): { x: number; y: number } | null => {
  // Only the trunk's own panel hangs under the drawing now: a lane's detail is inside its band, with no guide to draw.
  if (!active || selectedLane >= 0) return null;
  const dot = placed.find((item) => item.node.id === active);
  if (dot) return { x: dot.cx, y: dot.cy + (dot.above ? 8 : 24) };
  const related = graph.related.findIndex((item) => item.id === active);
  if (related >= 0) return { x: x.dots[PR]!, y: relatedY(related) + 24 };
  if (active === TRACK_ID) return { x: x.name + 30, y: trackY + 14 };
  return null;
});
$effect(() => { anchor = point ? point.x - scrolled : null; });

const tipOf = nodeTip;
</script>

<svelte:window onpointermove={windowPointerMove} onpointerup={windowPointerUp} />

<div class="cg-scroll" bind:this={scroller} bind:clientWidth={width} style:max-height={viewportHeight ? `${Math.max(24, viewportHeight - 2)}px` : undefined} onscroll={(event) => (scrolled = event.currentTarget.scrollLeft)}>
  <div class="cg-canvas" bind:this={canvas} style:width={`${x.total}px`} style:height={`${height}px`}>
    {#each graph.lanes as lane, index (lane.name)}
      <div class="cg-lane-band" class:on={selectedLane === index} class:specs={lane.kind === 'specs'} aria-hidden="true"
        style:left={`${bandLeft}px`} style:top={`${laneY(index) - bandAboveOf(index)}px`} style:width={`${bandWidth}px`}
        style:height={`${bandAboveOf(index) + BAND_BELOW + extraOf(index)}px`} style:--lane-hue={hue(index)}></div>
    {/each}
    <svg width={x.total} height={height} aria-hidden="true">
      <!-- The trunk: done up to Review, then the long dashed way to Sync and Archive above the branches. -->
      <path class="cg-line" class:cg-todo={!trunkDone} d={`M${x.propose} ${TRUNK_Y}H${x.review}`} style:stroke="var(--primary)" />
      <path class="cg-line cg-todo" d={`M${x.review} ${TRUNK_Y}H${x.archive}`} style:stroke="var(--primary)" />
      {#each graph.lanes as lane, index (lane.name)}
        {@const y = laneY(index)}
        {@const last = reached(lane.nodes)}
        {@const solidTo = last < 0 ? x.name : x.dots[last]!}
        <!-- A branch leaves the trunk at Review going down, then runs right through its steps: each on its own line,
             a little right of the one above, so neither the branches nor the repo names beside them ever cross. It ends
             at its Merge step; a lane no longer rises back into Sync. -->
        {@const out = leave(index)}
        <path class="cg-line" d={`M${out} ${TRUNK_Y}V${y - 6}Q${out} ${y} ${out + 6} ${y}H${Math.max(solidTo, out + 6)}`} style:stroke={hue(index)} />
        {#if solidTo < x.dots[STEPS - 1]!}
          <path class="cg-line cg-todo" d={`M${Math.max(solidTo, out + 6)} ${y}H${x.dots[STEPS - 1]!}`} style:stroke={hue(index)} />
        {/if}
      {/each}
      {#each graph.related as pr, index (pr.id)}
        {@const y = relatedY(index)}
        {@const out = leave(graph.lanes.length + index)}
        {@const back = rise(graph.lanes.length + index)}
        <!-- Another repo's pull request: no branch of this change, so a thin dashed lane with its one dot, rising into Sync. -->
        <path class="cg-related" d={`M${out} ${TRUNK_Y}V${y - 6}Q${out} ${y} ${out + 6} ${y}H${back - 6}Q${back} ${y} ${back} ${y - 6}V${TRUNK_Y}`} />
        {@const on = selected.has(pr.id)}
        {#if on}<circle class="cg-halo" cx={x.dots[PR]} cy={y} r="10.5" />{/if}
        <circle class={`cg-dot ${pr.state}`} class:selected={on} cx={x.dots[PR]} cy={y} r={on ? 6.5 : pr.state === 'current' ? 5 : 4.5} />
      {/each}
      <!-- The link being made: the dashed preview follows the target or the pointer, in the working look while it starts. -->
      {#if preview}
        <line class="cg-link cg-link-preview" class:cg-link-running={linkRunning} x1={preview.from.x} y1={preview.from.y} x2={preview.to.x} y2={preview.to.y} />
      {/if}
      {#if point}<path class="cg-guide" d={`M${point.x} ${point.y}V${height}`} />{/if}
      {#each placed as item (item.node.id)}
        {#if !item.node.linkEnv}
          {@const on = selected.has(item.node.id)}
          {@const dim = dimmedGroups.has(item.group) && !on}
          {#if item.node.running}<circle class="cg-pulse" cx={item.cx} cy={item.cy} r={item.big ? 10 : 8} />{/if}
          {#if on}<circle class="cg-halo" cx={item.cx} cy={item.cy} r={item.big ? 13.5 : 10.5} />{/if}
          <circle class={`cg-dot ${item.node.state}`} class:selected={on} class:big={item.big} class:dim={dim && hovered !== item.node.id}
            cx={item.cx} cy={item.cy} r={on ? (item.big ? 8 : 6.5) : item.big ? 6 : item.node.state === 'current' || item.node.state === 'needs' ? 5 : 4.5} />
        {/if}
      {/each}
    </svg>
    {#each links as link (link.id)}
      <button type="button" class="cg-link-hit" aria-pressed={selected.has(link.id)} aria-label={link.tip}
        data-tip-immediate data-tip={`${link.tip}. Pick it to link or unlink.`}
        style:left={`${link.hit.left}px`} style:top={`${link.hit.top}px`} style:width={`${link.hit.width}px`} style:height={`${link.hit.height}px`}
        style:transform={`rotate(${link.hit.angle}deg)`} onclick={() => onPick(link.id)}></button>
    {/each}
    {#each graph.lanes as lane, index (lane.name)}
      {#if laneHead}
        <!-- With its env rows the head fills the band's width (both rows' controls need the room); the plain repo line hugs
             the branch start as before. -->
        <div class="cg-lane-head" class:on={selectedLane === index} class:specs={lane.kind === 'specs'} style:left={`${headLeft}px`} style:top={`${laneY(index) - headAboveOf(index)}px`}
          style:width={`${headWidth}px`} style:--lane-hue={hue(index)}>
          {@render laneHead({ lane, index })}
        </div>
      {:else}
        <button type="button" class="cg-lane" aria-pressed={selected.has(repoId(lane.name))} style:left={`${x.name - 3}px`} style:top={`${laneY(index) - 22}px`}
          style:max-width={`${x.dots[STEPS - 1]! - x.name}px`} style:color={hue(index)} data-tip-immediate data-tip={lane.kind === 'specs' ? 'Specs: the change files and their pull request' : `${lane.name}: its checkout, services and pull request`}
          onclick={() => onPick(repoId(lane.name))}>{laneLabel(lane.name)}</button>
      {/if}
    {/each}
    <!-- Link lines are a layer of their own above the lane boxes and heads, so a direct line stays visible across them;
         they take no pointer events and stay under the pills and buttons, which keep their clicks. -->
    <svg class="cg-link-layer" width={x.total} height={height} aria-hidden="true">
      {#each links as link (link.id)}
        <path class={`cg-link ${link.state}`} d={link.path} />
        {#if selected.has(link.id)}<path class="cg-sel" d={link.outline} />{/if}
      {/each}
    </svg>
    {#each graph.lanes as lane, index (lane.name)}
      {@const linkX = x.dots[REPO_LINK]!}
      <!-- The Link column's pill: Local | K8s side by side, each half filled by its own state. Clicking a half selects
           that environment's links; dragging from it starts a link to another lane's half of the same environment.
           The specs lane has no services to link, so it draws no pill. -->
      {#if lane.kind === 'code'}
      <div class="cg-link-pill" role="group" aria-label={`Links of ${laneLabel(lane.name)}`}
        style:left={`${linkX - LINK_PILL_W / 2}px`} style:top={`${laneY(index) - LINK_PILL_H / 2}px`}
        style:width={`${LINK_PILL_W}px`} style:height={`${LINK_PILL_H}px`}>
        {#each LINK_ENV_ORDER as env (env)}
          {@const node = lane.nodes.find((item) => item.linkEnv === env)}
          {#if node}
            {@const dotRef = { lane: lane.name, env }}
            {@const dotId = linkDotId(dotRef)}
            {@const hasService = linkDots.some((dot) => dot.lane === lane.name && dot.env === env)}
            {@const target = !!linkTargets && linkTargets.has(dotId)}
            {@const starting = linkRunning && !!linkLine && dotId === linkDotId(linkLine.from)}
            <button type="button" class={`cg-link-half cg-link-dot ${linkHalfTone(node.state)}`}
              class:dim={dimmedGroups.has(lane.name) && !selected.has(node.id)}
              class:is-link-target={target} class:is-link-aim={target && dragAim === node.id}
              class:is-link-starting={starting} class:is-link-off={!!linkSource && !target && dotId !== linkSource}
              data-dot={dotId}
              aria-pressed={selected.has(node.id)}
              aria-label={tipOf(node).replace(/\n/g, ', ')} data-tip-immediate data-tip={`${linkDragHint(env, hasService)}\n${tipOf(node)}`}
              onclick={() => linkClick(node.id)} onpointerdown={(event) => linkPointerDown(event, dotRef)}
              onmouseenter={() => (hovered = node.id)} onmouseleave={() => { if (hovered === node.id) hovered = null; }}
              onfocus={() => (hovered = node.id)} onblur={() => { if (hovered === node.id) hovered = null; }}>{LINK_ENV_LABEL[env]}</button>
          {/if}
        {/each}
      </div>
      {/if}
    {/each}
    {#each graph.related as pr, index (pr.id)}
      {@const y = relatedY(index)}
      <button type="button" class="cg-lane cg-related-name" aria-pressed={selected.has(pr.id)} style:left={`${x.name - 3}px`} style:top={`${y - 22}px`}
        style:max-width={`${x.dots[PR]! - x.name - 2}px`} data-tip-immediate data-tip={pr.detail} onclick={() => onPick(pr.id)}>{pr.label} · related PR</button>
      <button type="button" class={`cg-step ${pr.state}`} aria-pressed={selected.has(pr.id)} style:left={`${x.dots[PR]! - gap / 2}px`} style:top={`${y - 20}px`} style:width={`${gap}px`}
        aria-label={`${pr.label}: ${stateWord(pr.state, false, pr.word)}`} data-tip-immediate data-tip={`${pr.label}: ${stateWord(pr.state, false, pr.word)}\n${pr.detail}`} onclick={() => onPick(pr.id)}><span class="cg-label">PR</span></button>
      {#if pr.badge}
        {@const badge = pr.badge}
        <span class={`cg-badge ${badge.tone}`} style:left={`${x.dots[PR]!}px`} style:top={`${y - 19}px`} aria-hidden="true">{#if badge.icon}<Icon name={badge.icon} size={10} stroke={2} />{/if}{badge.text}</span>
      {/if}
    {/each}
    {#if graph.lanes.length}
      <button type="button" class="cg-track" aria-pressed={selected.has(TRACK_ID)} use:measureTrack style:left={`${x.name - 3}px`} style:top={`${trackY}px`} style:width={`${x.total - (x.name - 3) - PAD}px`}
        data-tip-immediate data-tip="Track a pull request of another repo: one that blocks yours or that impacts your implementation" onclick={() => onPick(TRACK_ID)}>+ Related PR (e.g., PRs that block yours or PRs that impact your implementation)</button>
    {/if}
    {#each placed as item (item.node.id)}
      {#if !item.node.linkEnv}
        {@const edge = item.node.id === graph.start[0]?.id ? 'start' : item.node.id === graph.end[1]?.id ? 'end' : ''}
        {@const span = edge === 'start' ? START_MIN : edge === 'end' ? END_MIN : item.big ? BIG_SPAN : gap}
        <button type="button" class={`cg-step ${item.node.state} ${edge}`} class:above={item.above} class:big={!!item.big}
          class:dim={dimmedGroups.has(item.group) && !selected.has(item.node.id)}
          aria-pressed={selected.has(item.node.id)}
          style:left={`${edge === 'start' ? item.cx - 10 : edge === 'end' ? item.cx + 10 - span : item.cx - span / 2}px`}
          style:top={`${item.above ? item.cy - (item.big ? 37 : 34) : item.cy - 20}px`} style:width={`${span}px`}
          aria-label={tipOf(item.node).replace(/\n/g, ', ')} data-tip-immediate data-tip={tipOf(item.node)} onclick={() => onPick(item.node.id)}
          onmouseenter={() => (hovered = item.node.id)} onmouseleave={() => { if (hovered === item.node.id) hovered = null; }}
          onfocus={() => (hovered = item.node.id)} onblur={() => { if (hovered === item.node.id) hovered = null; }}>
          <span class="cg-label">{item.node.label}</span>
        </button>
        {#if item.node.badge}
          {@const badge = item.node.badge}
          <!-- Centred above the dot and inside the step's hit area (which reaches up to it): in a lane the label is under the
               dot, and on the trunk the label is over the dot, so the badge sits above the label there. -->
          <span class={`cg-badge ${badge.tone}`} style:left={`${item.cx}px`} style:top={`${item.above ? item.cy - (item.big ? 37 : 34) : item.cy - 19}px`} aria-hidden="true">{#if badge.icon}<Icon name={badge.icon} size={10} stroke={2} />{/if}{badge.text}</span>
        {/if}
      {/if}
    {/each}
    <!-- The trunk step's detail, under the trunk's line and above the first lane: the lanes make room for its height. -->
    {#if openTrunk && trunkDetail}
      <div class="cg-trunk-detail" use:trackDetail={TRUNK_KEY} style:left={`${PAD}px`} style:top={`${TRUNK_TOP}px`} style:width={`${Math.max(240, x.total - 2 * PAD)}px`}>
        {@render trunkDetail({ id: openTrunk })}
      </div>
    {/if}
    <!-- The picked step's detail, inside its own lane under the steps: one box per lane, its own scroll for long content. -->
    {#if laneDetail}
      {#each graph.lanes as lane, index (lane.name)}
        {#if openDetails[lane.name]}
          <div class="cg-lane-detail" use:trackDetail={lane.name} style:left={`${bandLeft + 12}px`} style:top={`${laneY(index) + DETAIL_TOP}px`} style:width={`${bandWidth - 24}px`} style:--lane-hue={hue(index)}>
            {@render laneDetail({ lane, index, id: openDetails[lane.name]! })}
          </div>
        {/if}
      {/each}
    {/if}
    <!-- The link confirm popover: right at the source dot, inside the drawing so it scrolls with it. -->
    {#if linkPopover && linkConfirm && popAt}
      <div class="cg-link-pop" style:left={`${popAt.left}px`} style:top={`${popAt.top}px`} style:width={`${popAt.width}px`}>
        {@render linkPopover({ from: linkConfirm.from, to: linkConfirm.to })}
      </div>
    {/if}
  </div>
</div>

<style>
  /* The drawing's own viewport: it scrolls in both directions when the panel or the zoom cannot hold it whole, and its
     height is capped to the side panel's visible height so neither scrollbar is ever out of reach below the fold. */
  .cg-scroll { overflow: auto; min-width: 0; }
  .cg-canvas { position: relative; }
  svg { position: absolute; inset: 0; overflow: visible; }
  .cg-line { fill: none; stroke-width: 2; }
  .cg-line.cg-todo { stroke-width: 1.25; stroke-dasharray: 3 3; opacity: .45; }
  /* A repo's band is a little lift off the panel with its own hue at the edges: a group, not another control. */
  .cg-lane-band { position: absolute; pointer-events: none; box-sizing: border-box; border: 1px solid color-mix(in srgb, var(--lane-hue) 26%, var(--border)); border-left: 2px solid color-mix(in srgb, var(--lane-hue) 72%, var(--border)); background: color-mix(in srgb, var(--lane-hue) 6%, var(--surface)); }
  /* A picked lane's band is the container of that lane's step detail: the same surface as the trunk's detail (one background), with the single left border in the lane's hue and no other edge. */
  .cg-lane-band.on { border: 0; border-left: 2px solid color-mix(in srgb, var(--lane-hue) 72%, var(--border)); background: var(--bg); }
  /* The specs lane is the store's, not a repo's: always the top band, a dashed edge and a stronger tint so it never reads as one more repo. */
  .cg-lane-band.specs { border-style: dashed; border-left-style: solid; border-color: color-mix(in srgb, var(--lane-hue) 45%, var(--border)); border-left-color: var(--lane-hue); background: color-mix(in srgb, var(--lane-hue) 9%, var(--surface-raised)); }
  .cg-lane-band.specs.on { border: 0; border-left: 2px solid var(--lane-hue); background: var(--bg); }
  /* A drawn link carries its own state: solid green linked, dashed muted not linked, dashed amber state unknown. */
  .cg-link { fill: none; stroke: var(--muted); stroke-width: 1.5; stroke-dasharray: 2 3; pointer-events: none; }
  .cg-link-layer { pointer-events: none; }
  /* The link being made (preview, or starting now): the same dashed line as a drawn link, primary while it starts. */
  .cg-link-preview.cg-link-running { stroke: var(--primary); }
  .cg-link.done { stroke: var(--ok); stroke-dasharray: none; }
  .cg-link.current { stroke: var(--warn); }
  .cg-dot { fill: var(--bg); stroke: var(--border-strong); stroke-width: 1.5; }
  /* A finished step is green on the trunk and in every lane: the lane's hue stays in its band, its name and its branch
     line, so "done" reads as complete rather than as the lane's colour. */
  .cg-dot.done { fill: var(--ok); stroke: var(--ok); }
  .cg-dot.current { stroke: var(--accent); stroke-width: 2; }
  .cg-dot.stale { stroke: var(--warn); stroke-width: 1.75; stroke-dasharray: 2 1.75; }
  .cg-dot.failed { fill: var(--error-bright); stroke: var(--error-bright); }
  .cg-dot.needs { stroke: var(--warn); stroke-width: 2; fill: color-mix(in srgb, var(--warn) 25%, var(--bg)); }
  .cg-sel { fill: none; stroke: var(--primary); stroke-width: 1.25; }
  /* A picked step grows a soft primary halo and a wider stroke; its lane's other steps dim until hovered or picked. */
  .cg-halo { fill: color-mix(in srgb, var(--primary) 18%, transparent); stroke: var(--primary); stroke-width: 1.25; }
  .cg-dot.selected { stroke: var(--primary); stroke-width: 2; }
  .cg-dot.dim { opacity: .5; }
  .cg-step.dim { opacity: .58; }
  .cg-step.dim:hover, .cg-step.dim:focus-visible { opacity: 1; }
  /* From the picked item down to the panel that zooms in on it. */
  .cg-guide { fill: none; stroke: var(--primary); stroke-width: 1; stroke-dasharray: 2 2; opacity: .7; }
  .cg-related { fill: none; stroke: var(--muted); stroke-width: 1.25; stroke-dasharray: 2 3; opacity: .7; }
  /* Motion means working: only a dot whose session runs now breathes. */
  .cg-pulse { fill: none; stroke: var(--accent); stroke-width: 1.5; opacity: 0; }
  @media (prefers-reduced-motion: no-preference) {
    .cg-pulse { animation: cg-breathe 2.4s ease-in-out infinite; }
  }
  @keyframes cg-breathe { 0%, 100% { opacity: 0; } 50% { opacity: .55; } }

  /* A repo's name: a button that picks the repo itself (its checkout, services and pull request). */
  .cg-lane { position: absolute; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 1px 3px; border: 1px solid transparent; background: transparent; font: inherit; font-size: var(--type-hint); font-weight: 600; line-height: 13px; cursor: pointer; }
  .cg-lane:hover { text-decoration: underline; }
  .cg-lane[aria-pressed="true"], .cg-track[aria-pressed="true"] { border-color: var(--primary); }
  /* A repo's real Code row sits in its band, so its name, state and controls read as part of the branch. The outer
     band carries the hue; the inner row drops its own spine to keep one marker per repo. */
  .cg-lane-head { position: absolute; display: flex; justify-content: stretch; align-items: center; min-width: 0; background: color-mix(in srgb, var(--lane-hue) 6%, var(--surface)); }
  .cg-lane-head.on { background: transparent; }
  .cg-lane-head.specs { background: color-mix(in srgb, var(--lane-hue) 9%, var(--surface-raised)); }
  .cg-lane-head.specs.on { background: transparent; }
  .cg-lane-head :global(.os-repo) { flex: 1 1 auto; min-width: 0; gap: 0; border-left-color: transparent; }
  .cg-lane-head :global(.os-repo-head .ws-env-repo-name) { color: var(--lane-hue); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cg-lane-head :global(.os-repo-state) { flex: 0 0 auto; max-width: 45%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cg-lane-head :global(.os-repo-head) { width: 100%; }
  .cg-related-name { color: var(--muted); font-weight: 400; }
  .cg-track { position: absolute; box-sizing: border-box; padding: 1px 3px; border: 1px solid transparent; background: transparent; color: var(--faint); font: inherit; font-size: var(--type-figure); line-height: 13px; text-align: left; white-space: normal; cursor: pointer; }
  .cg-track:hover { color: var(--text); }
  /* The line between two linked branches is picked along its own straight segment: a transparent strip as long as the
     line, rotated with it; the lane heads, pills and step buttons sit above it, so their clicks always win. */
  .cg-link-hit { position: absolute; transform-origin: 0 50%; padding: 0; border: 0; background: transparent; cursor: pointer; }
  .cg-lane:focus-visible, .cg-track:focus-visible, .cg-link-hit:focus-visible { outline: 1px solid var(--primary); }
  /* A step is its dot, badge and label: one button. A lane's label stays under its dot and the trunk's over it; the badge
     sits above both, inside the hit area. The padding keeps the label at the same height while the box reaches over it. */
  .cg-step { position: absolute; display: flex; flex-direction: column; justify-content: flex-start; align-items: center; min-height: 36px; padding: 29px 0 0; border: 0; background: transparent; color: var(--muted); font: inherit; cursor: pointer; }
  .cg-step.above { height: 43px; padding: 13px 0 0; }
  /* Update Specs is the trunk's slightly bigger step: a larger dot (in the SVG) and a larger, semibold label. */
  .cg-step.above.big { height: 49px; }
  .cg-step.big .cg-label { font-size: calc(var(--type-figure) + 1px); font-weight: 600; line-height: 14px; }
  /* The Link column's pill: Local | K8s side by side in one bordered box, each 44×18 inside its 1px border, its fill
     carrying its state (linked green, not linked muted, unknown/unreadable amber). */
  .cg-link-pill { position: absolute; box-sizing: border-box; display: flex; border: 1px solid var(--border-strong); border-radius: 5px; overflow: hidden; background: var(--surface); }
  .cg-link-half { box-sizing: border-box; flex: 1 1 0; min-width: 0; height: 100%; display: flex; align-items: center; justify-content: center; padding: 0; border: 0; font: inherit; font-size: var(--type-figure); font-weight: 600; line-height: 1; cursor: grab; }
  .cg-link-half + .cg-link-half { border-left: 1px solid var(--border-strong); }
  .cg-link-half.done { background: var(--ok); color: var(--on-primary); }
  .cg-link-half.todo { background: color-mix(in srgb, var(--muted) 14%, transparent); color: var(--muted); }
  .cg-link-half.current { background: var(--warn); color: var(--on-primary); }
  .cg-link-half:hover { text-decoration: underline; }
  .cg-link-half:active { cursor: grabbing; }
  .cg-link-half:focus-visible { outline: 1px solid var(--primary); outline-offset: 1px; }
  .cg-link-half[aria-pressed="true"] { outline: 1px solid var(--primary); outline-offset: -1px; }
  /* While a Link half is hovered or dragged from, the halves it can link to carry the primary ring and the one aimed at
     fills; the other halves dim, and the source half keeps the running look while the link starts. */
  .cg-link-half.is-link-target { outline: 1px solid var(--primary); outline-offset: 1px; }
  .cg-link-half.is-link-aim { background: color-mix(in srgb, var(--primary) 45%, var(--surface)); color: var(--primary-text); }
  .cg-link-half.is-link-starting { outline: 1px solid var(--primary); outline-offset: 1px; }
  .cg-link-half.is-link-off { opacity: .45; }
  .cg-link-half.dim { opacity: .58; }
  .cg-link-half.dim:hover, .cg-link-half.dim:focus-visible { opacity: 1; }
  .cg-step:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  /* A label may reach a little into its neighbours' room (their names are shorter) before it is cut. */
  .cg-label { max-width: calc(100% + 8px); text-align: center; font-size: var(--type-figure); line-height: 12px; padding: 0 1px; }
  /* The first and last dot of the trunk sit at the edges: their labels start (end) at the dot instead of centring. */
  .cg-step.start { align-items: flex-start; }
  .cg-step.end { align-items: flex-end; }
  /* The trunk's middle dots stand apart: their labels may use the room around them. */
  .cg-step.above:not(.start):not(.end) .cg-label { max-width: none; white-space: nowrap; }
  .cg-step:hover .cg-label { color: var(--text); }
  .cg-step.todo .cg-label { color: var(--faint); }
  .cg-step.done .cg-label { color: var(--text); }
  .cg-step.current .cg-label { color: var(--accent); }
  .cg-step.stale .cg-label, .cg-step.needs .cg-label { color: var(--warn); }
  .cg-step.failed .cg-label { color: var(--error-bright); }
  .cg-step[aria-pressed="true"] .cg-label { color: var(--primary-text); }
  /* A step's detail inside its lane: no card of its own, a hairline in the lane's hue along the left, and its own scroll
     (the box is a fixed height so the lane's steps and the lanes below it never move while it scrolls). */
  /* The trunk's own detail: same quiet box, its edge in the trunk's accent, spanning the drawing under its dots. */
  /* The page background hides the trunk's guide line where the detail sits (the panel is no longer opaque like the old one). */
  /* A detail grows with its content (no max-height or inner scroll): trackDetail measures its real height so the lane
     below and the trunk's lanes move down by it, and the whole drawing scrolls with the page when it gets long. */
  .cg-trunk-detail { position: absolute; box-sizing: border-box; padding: 2px 2px 6px 10px; background: var(--bg); border-left: 2px solid color-mix(in srgb, var(--primary) 55%, transparent); }
  /* Its surface matches the picked band's, so the link lines drawn between lanes never show through the detail's rows. */
  /* The lane's band already draws the surface and the one left border, so the detail box inside it adds neither. */
  .cg-lane-detail { position: absolute; box-sizing: border-box; padding: 2px 2px 6px 10px; background: transparent; }
  /* The confirm popover of a link: a quiet box under the source dot, the pair's names, the optional hint and Start/Cancel. */
  .cg-link-pop { position: absolute; box-sizing: border-box; display: grid; gap: 6px; padding: 8px; border: 1px solid var(--border-strong); border-left: 2px solid var(--primary); background: var(--surface-raised); box-shadow: var(--shadow-pop); }
  .cg-badge { position: absolute; display: inline-flex; align-items: center; gap: 1px; transform: translateX(-50%); pointer-events: none; font-size: var(--type-figure); font-weight: 700; line-height: 11px; white-space: nowrap; }
  .cg-badge.warn { color: var(--warn); }
  .cg-badge.error { color: var(--error-bright); }
  .cg-badge.accent { color: var(--accent); }
  .cg-badge.ok { color: var(--ok); }
</style>
