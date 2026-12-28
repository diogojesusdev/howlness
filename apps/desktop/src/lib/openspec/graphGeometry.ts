import type { LinkEnv } from './changeGraph';

/**
 * Pure geometry of the change graph's drawing: the columns and the direct line a link takes from one lane's Link half
 * to another's. The component supplies the lane heights (they depend on open details) and draws what these helpers
 * return; tests check that the columns fit at any panel width and that a link runs straight from half to half.
 */

/** A selected dot's halo is 10.5px around the dot plus its 1.25px stroke: the drawing keeps this much clear of both edges. */
export const DOT_HALO = 10.5 + 1.25 / 2;
/** Propose's label starts at its dot and Archive's ends at it; the edge keeps room for a selected halo too. */
export const PAD = 12;
/** Propose (its label starting at the dot) and Review stand side by side with their whole names: never closer. */
export const START_MIN = 52;
/** Sync and Archive (its label ending at the dot), likewise. */
export const END_MIN = 46;
/** The elbow between where a branch leaves the trunk and its first dot. */
export const ELBOW = 18;
/** Below this two neighbouring labels ("Specs", "Commit") or their status badges would touch, and the drawing scrolls instead. */
export const MIN_GAP = 36;
export const MAX_GAP = 50;
/** The trunk's dots sit low enough for a label over the dot and, when a step has trouble, its badge over the label. */
export const TRUNK_Y = 39;
/** With a repo's Code row and its band above the branch, the lane needs room for both the header and its labels. */
export const HEAD_LANE_FIRST = 122;
export const HEAD_LANE_GAP = 111;
/** The head sits 4px higher than it once did: that room is the badge's, which needs 2px of air above the dot. */
export const HEAD_ABOVE = 65;
/** The band's padding: its edge hugs the header, branch and labels without drawing a full card around them. */
export const BAND_ABOVE = 51;
export const BAND_BELOW = 38;
/** The specs lane's head is one short row (no services), so its band and head start closer to the branch than a repo's. */
export const SPECS_BAND_ABOVE = 48;
export const SPECS_HEAD_ABOVE = 44;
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

/** Room kept between the pill's right half and the Merge column's label and dot halo (half a 29px label + 2px). */
export const MERGE_CLEAR = 17;
/** How far the picked link's outline sits outside its line. */
export const LINK_OUTLINE = 4;
/** How thick the invisible hit strip along a link line is. */
export const LINK_HIT = 12;
/** A lane's open detail sits this far below its branch line (it starts under the step labels). */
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
}

export interface ColumnsInput {
  width: number;
  laneCount: number;
  laneHead: boolean;
  envRows: boolean;
}

const leaveAt = (review: number, index: number): number => review + BUS * Math.min(index, BUS_MAX - 1);

/** The drawing's columns, band and head for one panel width and lane count. */
export function graphColumns({ width, laneCount, laneHead, envRows }: ColumnsInput): GraphColumns {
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
    const total = archive + PAD;
    return {
      gap,
      x: { propose, review, name, first, dots, apply, specs, sync, archive, total },
      bandLeft,
      bandWidth: bandRight - bandLeft,
      headLeft,
      headWidth,
      headRight,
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

/** Where a lane's link line meets its pill: the centre of that environment's half, both at the lane's height. */
export const linkEndX = (cols: GraphColumns, env: LinkEnv): number => cols.x.dots[REPO_LINK]! + LINK_HALF[env];

/** One drawn link between two lanes (its env and endpoints), without coordinates. */
export interface LinkSpan {
  fromLane: number;
  toLane: number;
}

export interface LinkRoute {
  /** The centre x of the environment's pill half, where the line leaves and meets each lane. */
  endX: number;
  from: Point;
  to: Point;
  /** The two endpoints, in the shape outlinePath takes. */
  points: Point[];
}

/** One link's direct line: from the centre of its environment's half on one lane to the centre of the same half on the
 * other lane. No shelves and no gutter: the line is straight and may cross lanes, heads and labels. */
export function linkRoute(cols: GraphColumns, span: LinkSpan, env: LinkEnv, lanesY: readonly number[]): LinkRoute {
  const endX = linkEndX(cols, env);
  const from = { x: endX, y: lanesY[span.fromLane]! };
  const to = { x: endX, y: lanesY[span.toLane]! };
  return { endX, from, to, points: [from, to] };
}

export interface LinkHit { left: number; top: number; width: number; height: number; angle: number }

/** The invisible hit strip along a link line: a rectangle as long as the line and `thickness` thick, rotated around
 * its start point by `angle` degrees, so the whole straight segment can be clicked or focused. */
export function linkHitBox(route: LinkRoute, thickness: number = LINK_HIT): LinkHit {
  const dx = route.to.x - route.from.x;
  const dy = route.to.y - route.from.y;
  return {
    left: route.from.x,
    top: route.from.y - thickness / 2,
    width: Math.hypot(dx, dy),
    height: thickness,
    angle: (Math.atan2(dy, dx) * 180) / Math.PI,
  };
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

