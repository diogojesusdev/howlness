import type { LinkEnv } from './changeGraph';

/**
 * Pure geometry of the change graph's drawing: the columns, the lane heads' boxes and the route a link line takes from
 * one lane's Link half to another's. The component supplies the lane heights (they depend on open details) and draws
 * what these helpers return; tests check that a link line's corridor never crosses a lane head at any panel width.
 */

/** A selected dot's halo is 10.5px around the dot plus its 1.25px stroke: the drawing keeps this much clear of both edges. */
export const DOT_HALO = 10.5 + 1.25 / 2;
/** Propose's label starts at its dot and Archive's ends at it; the edge keeps room for a selected halo too. */
export const PAD = 12;
/** Propose (its label starting at the dot) and Review stand side by side with their whole names: never closer. */
export const START_MIN = 44;
/** Sync and Archive (its label ending at the dot), likewise. */
export const END_MIN = 38;
/** The elbow between where a branch leaves the trunk and its first dot. */
export const ELBOW = 18;
/** Below this two neighbouring labels ("Specs", "Commit") or their status badges would touch, and the drawing scrolls instead. */
export const MIN_GAP = 36;
export const MAX_GAP = 50;
/** The trunk's dots sit low enough for a label over the dot and, when a step has trouble, its badge over the label. */
export const TRUNK_Y = 39;
/** With a repo's Code row and its band above the branch, the lane needs room for both the header and its labels. */
export const HEAD_LANE_FIRST = 103;
export const HEAD_LANE_GAP = 92;
/** The head sits 4px higher than it once did: that room is the badge's, which needs 2px of air above the dot. */
export const HEAD_ABOVE = 46;
/** The band's padding: its edge hugs the header, branch and labels without drawing a full card around them. */
export const BAND_ABOVE = 51;
export const BAND_BELOW = 38;
/** A lane head with its environment rows: the repo line plus two 24px rows, 2px apart, 2px below the line. */
export const ENV_ROWS = 52;
/** The narrowest a lane head with env rows may get before its service names start to give way (they cut with an ellipsis). */
export const HEAD_MIN_ENV = 200;
/** A bare lane label (an archived change) is shorter than a Code row, so its band starts a little lower. */
export const PLAIN_LANE_FIRST = 83;
export const PLAIN_LANE_GAP = 72;
export const PLAIN_BAND_ABOVE = 27;
export const STEPS = 6;
/** The Link column: links between branches are drawn beside it. */
export const REPO_LINK = 4;
/** The Link column's pill: two halves `Local | K8s`, each 44px wide and 18px high inside a 1px border, centred on the
 * column's x. */
export const LINK_HALF_W = 44;
export const LINK_HALF_H = 18;
export const LINK_PILL_W = LINK_HALF_W * 2 + 2;
export const LINK_PILL_H = LINK_HALF_H + 2;
/** A half's centre from the Link column's x: the left Local half and the right K8s half, meeting at the centre. */
export const LINK_HALF: Record<LinkEnv, number> = { local: -LINK_HALF_W / 2, k8s: LINK_HALF_W / 2 };
/** Extra room before the Link column: the pill's left half and CI's dot halo sit clear of each other, less the minimum gap. */
export const LINK_W = Math.ceil(LINK_PILL_W / 2 + DOT_HALO + 2 - MIN_GAP);
/** Apply and Update Specs are the trunk's slightly bigger steps: their labels reach wider than a lane column. */
export const BIG_SPAN = 92;
/** Branches leave the trunk (and a related pull request rises back into Sync) this far apart, for up to this many of them. */
export const BUS = 4;
export const BUS_MAX = 3;

/** Every lane head ends this far above its branch line: below it the link route may leave the Link halves. */
export const HEAD_BELOW = 22;
/** Link lines run in a gutter this far right of the lane head, so no head's background can cover them. */
export const LINK_GUTTER_GAP = 6;
/** The vertical lines of neighbouring links sit 6px apart (also the width of their hit target). */
export const LINK_SPACING = 6;
/** Room kept between the pill's right half and the Merge column's label and dot halo (half a 29px label + 2px). */
export const MERGE_CLEAR = 17;
/** The horizontal shelf of a lane's links sits this far below its branch line, clear of the step labels. */
export const SHELF_TOP = 28;
/** Distance between a lane's stacked shelves: the picked link's outline stays clear of its neighbour's line. */
export const SHELF_STEP = 8;
/** How far the picked link's outline sits outside its line. */
export const LINK_OUTLINE = 4;
/** The radius of the route's rounded elbows. */
export const ROUTE_RADIUS = 4;
/** A lane detail without links sits this far below the branch line (it starts under the step labels). */
export const DETAIL_TOP = 26;

export interface Point { x: number; y: number }

export interface GraphColumns {
  gap: number;
  x: { propose: number; review: number; name: number; first: number; dots: number[]; apply: number; specs: number; sync: number; archive: number; total: number };
  bandLeft: number;
  bandWidth: number;
  headLeft: number;
  headWidth: number;
  /** The right edge of the head as drawn: stretched to its minimum where the panel is narrow. */
  headRight: number;
  /** The gutter's first column, right of the head's full band width. */
  gutterStart: number;
}

export interface ColumnsInput {
  width: number;
  laneCount: number;
  laneHead: boolean;
  envRows: boolean;
  linkCount: number;
}

const leaveAt = (review: number, index: number): number => review + BUS * Math.min(index, BUS_MAX - 1);

/** The drawing's columns, band, head and link gutter for one panel width and lane count. */
export function graphColumns({ width, laneCount, laneHead, envRows, linkCount }: ColumnsInput): GraphColumns {
  const bus = BUS * Math.min(Math.max(laneCount - 1, 0), BUS_MAX - 1);
  const toSync = 16 + bus;
  const fixed = 2 * PAD + START_MIN + END_MIN + bus + ELBOW + toSync + LINK_W;
  // The Link–Merge gap keeps the pill's right half clear of the Merge column's label and dot halo, and widens toward
  // MERGE_CLEAR when the panel can hold it. First the other gaps tighten a little so the drawing still fits the panel;
  // only when they reach their minimum does it scroll sideways.
  const corridorNeed = LINK_PILL_W / 2 + MERGE_CLEAR;
  const build = (gap: number) => {
    const propose = PAD;
    const review = PAD + Math.max(START_MIN, Math.round(gap * 0.85));
    const first = review + bus + ELBOW;
    const name = first - 6;
    const corridor = Math.max(0, corridorNeed - gap);
    const dots = Array.from({ length: STEPS }, (_, index) => first + index * gap + (index >= REPO_LINK ? LINK_W : 0) + (index > REPO_LINK ? corridor : 0));
    const sync = dots[STEPS - 1]! + toSync;
    const archive = sync + Math.max(END_MIN, Math.round(gap * 0.85));
    const apply = Math.round(review + (sync - review) / 3);
    const specs = Math.round(review + ((sync - review) * 2) / 3);
    const bandLeft = review - 12;
    const bandRight = dots[STEPS - 1]! + 44;
    const headLeft = envRows ? leaveAt(review, Math.max(laneCount - 1, 0)) + 3 : name - 8;
    const headBandRight = envRows ? dots[STEPS - 1]! + 40 : dots[STEPS - 1]! + 32;
    const headWidth = laneHead
      ? envRows
        ? Math.min(headBandRight - headLeft, Math.max(HEAD_MIN_ENV, width - headLeft - 6))
        : dots[STEPS - 1]! - name + 40
      : 0;
    const headRight = headLeft + headWidth;
    const gutterStart = headBandRight + LINK_GUTTER_GAP;
    const total = Math.max(archive + PAD, linkCount ? gutterStart + (linkCount - 1) * LINK_SPACING + LINK_OUTLINE : 0);
    return {
      gap,
      x: { propose, review, name, first, dots, apply, specs, sync, archive, total },
      bandLeft,
      bandWidth: bandRight - bandLeft,
      headLeft,
      headWidth,
      headRight,
      gutterStart,
    };
  };
  let gap = Math.max(MIN_GAP, Math.min(MAX_GAP, Math.floor((width - fixed) / (STEPS - 1))));
  let cols = build(gap);
  while (gap > MIN_GAP && cols.x.total > width) {
    gap -= 1;
    cols = build(gap);
  }
  return cols;
}

/** A lane head's box at its branch line's y, or null when the lane has no head. */
export function laneHeadBox(cols: GraphColumns, laneY: number, laneHead: boolean, envRows: boolean): { left: number; right: number; top: number; bottom: number } | null {
  if (!laneHead) return null;
  const above = HEAD_ABOVE + (envRows ? ENV_ROWS : 0);
  return { left: cols.headLeft, right: cols.headRight, top: laneY - above, bottom: laneY - HEAD_BELOW };
}

/** Where a lane's link line meets its pill: the centre of that environment's half, both at the lane's height. */
export const linkEndX = (cols: GraphColumns, env: LinkEnv): number => cols.x.dots[REPO_LINK]! + LINK_HALF[env];
/** The vertical line of a link in the gutter beside the lane heads. */
export const linkGutterX = (cols: GraphColumns, index: number): number => cols.gutterStart + index * LINK_SPACING;

/** One drawn link between two lanes (its env and endpoints), without coordinates. */
export interface LinkSpan {
  fromLane: number;
  toLane: number;
}

/** Per lane, the shelf level (0 = topmost) each incident link takes, ordered so their stubs and shelves never cross. */
export function linkShelfLevels(spans: readonly LinkSpan[]): Array<Map<number, number>> {
  const levels: Array<Map<number, number>> = [];
  const maxLane = spans.reduce((top, span) => Math.max(top, span.fromLane, span.toLane), -1);
  for (let lane = 0; lane <= maxLane; lane += 1) {
    // Links are indexed in their column order (index * LINK_SPACING); a lane's farther-right stub takes the higher shelf.
    const incident = spans.map((span, index) => ({ span, index })).filter(({ span }) => span.fromLane === lane || span.toLane === lane).map(({ index }) => index);
    levels.push(new Map(incident.map((index, rank) => [index, incident.length - 1 - rank])));
  }
  return levels;
}

/** How far below the branch line a shelf level sits. */
export const shelfOffset = (level: number): number => SHELF_TOP + level * SHELF_STEP;
/** How far below the branch line a lane's shelves (and the picked outline around them) reach; 0 with no links. */
export const shelfClear = (count: number): number => (count > 0 ? SHELF_TOP + (count - 1) * SHELF_STEP + LINK_OUTLINE + 2 : 0);
/** Where an open lane detail starts below the branch line: under the lane's link shelves when it has any. */
export const detailTop = (count: number): number => (count > 0 ? shelfClear(count) : DETAIL_TOP);
/** What the lane's band must hold below the branch line, shelves included. */
export const belowBase = (count: number): number => Math.max(BAND_BELOW, shelfClear(count));

export interface LinkRoute {
  /** The centre x of the environment's pill half, where the line leaves and meets each lane. */
  endX: number;
  gutterX: number;
  fromY: number;
  toY: number;
  fromShelf: number;
  toShelf: number;
  points: Point[];
}

/** The route of one link: from the centre of its environment's pill half down to its shelf, right to the gutter,
 * up/down the gutter, back to the target's shelf and up to its half. Every corner is a rounded elbow. */
export function linkRoute(cols: GraphColumns, index: number, span: LinkSpan, offsetX: number, lanesY: readonly number[], levels: ReadonlyArray<ReadonlyMap<number, number>>): LinkRoute {
  const endX = cols.x.dots[REPO_LINK]! + offsetX;
  const gutterX = linkGutterX(cols, index);
  const fromY = lanesY[span.fromLane]!;
  const toY = lanesY[span.toLane]!;
  const fromShelf = lanesY[span.fromLane]! + shelfOffset(levels[span.fromLane]?.get(index) ?? 0);
  const toShelf = lanesY[span.toLane]! + shelfOffset(levels[span.toLane]?.get(index) ?? 0);
  const points: Point[] = [
    { x: endX, y: fromY },
    { x: endX, y: fromShelf },
    { x: gutterX, y: fromShelf },
    { x: gutterX, y: toShelf },
    { x: endX, y: toShelf },
    { x: endX, y: toY },
  ];
  return { endX, gutterX, fromY, toY, fromShelf, toShelf, points };
}

const fmt = (value: number): string => `${Math.round(value * 100) / 100}`;
const fmtPoint = (point: Point): string => `${fmt(point.x)} ${fmt(point.y)}`;
const unit = (a: Point, b: Point): Point => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: dx / length, y: dy / length };
};
const shift = (point: Point, dir: Point, distance: number): Point => ({ x: point.x + dir.x * distance, y: point.y + dir.y * distance });

/** An open SVG path through the points with rounded elbows of at most `radius` at every corner. */
export function roundedPath(points: readonly Point[], radius: number): string {
  if (points.length < 2) return '';
  let out = `M${fmtPoint(points[0]!)}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const prev = points[index - 1]!;
    const corner = points[index]!;
    const next = points[index + 1]!;
    const inDir = unit(prev, corner);
    const outDir = unit(corner, next);
    const cut = Math.min(radius, Math.hypot(corner.x - prev.x, corner.y - prev.y) / 2, Math.hypot(next.x - corner.x, next.y - corner.y) / 2);
    const before = shift(corner, inDir, -cut);
    const after = shift(corner, outDir, cut);
    out += `L${fmtPoint(before)}Q${fmtPoint(corner)} ${fmtPoint(after)}`;
  }
  out += `L${fmtPoint(points[points.length - 1]!)}`;
  return out;
}

interface StrokeCmd { from: Point; to: Point; control?: Point }

/** One side of a polyline's thick outline, offset by `distance` to the side `side` (+1 or -1), with round outer joins. */
function offsetSide(points: readonly Point[], side: number, distance: number): StrokeCmd[] {
  const cmds: StrokeCmd[] = [];
  let current = shift(points[0]!, { x: -unit(points[0]!, points[1]!).y * side, y: unit(points[0]!, points[1]!).x * side }, distance);
  const normalOf = (a: Point, b: Point): Point => {
    const dir = unit(a, b);
    return { x: -dir.y * side, y: dir.x * side };
  };
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const dir = unit(a, b);
    const normal = normalOf(a, b);
    if (index === points.length - 2) {
      const end = shift(b, normal, distance);
      cmds.push({ from: current, to: end });
      current = end;
      break;
    }
    const nextDir = unit(b, points[index + 2]!);
    const nextNormal = normalOf(b, points[index + 2]!);
    const cross = dir.x * nextDir.y - dir.y * nextDir.x;
    const outer = cross * side < 0;
    const miter = { x: b.x + (normal.x + nextNormal.x) * distance, y: b.y + (normal.y + nextNormal.y) * distance };
    if (outer) {
      const along = shift(b, normal, distance);
      cmds.push({ from: current, to: along });
      const to = shift(b, nextNormal, distance);
      cmds.push({ from: along, to, control: miter });
      current = to;
    } else {
      cmds.push({ from: current, to: miter });
      current = miter;
    }
  }
  return cmds;
}

/** A closed SVG outline `distance` outside the polyline, with flat caps `distance` past both ends. */
export function outlinePath(points: readonly Point[], distance: number): string {
  if (points.length < 2) return '';
  const extended = points.map((point) => ({ ...point }));
  const firstDir = unit(points[0]!, points[1]!);
  const lastDir = unit(points[points.length - 2]!, points[points.length - 1]!);
  extended[0] = shift(points[0]!, firstDir, -distance);
  extended[extended.length - 1] = shift(points[points.length - 1]!, lastDir, distance);
  const left = offsetSide(extended, 1, distance);
  const right = offsetSide(extended, -1, distance);
  let out = `M${fmtPoint(left[0]!.from)}`;
  for (const cmd of left) out += cmd.control ? `Q${fmtPoint(cmd.control)} ${fmtPoint(cmd.to)}` : `L${fmtPoint(cmd.to)}`;
  out += `L${fmtPoint(right[right.length - 1]!.to)}`;
  for (let index = right.length - 1; index >= 0; index -= 1) {
    const cmd = right[index]!;
    out += cmd.control ? `Q${fmtPoint(cmd.control)} ${fmtPoint(cmd.from)}` : `L${fmtPoint(cmd.from)}`;
  }
  out += 'Z';
  return out;
}

/** Whether a point lies strictly inside a lane head's box. */
export const insideBox = (box: { left: number; right: number; top: number; bottom: number }, point: Point): boolean =>
  point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom;
