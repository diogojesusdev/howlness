import { describe, expect, it } from 'vitest';
import {
  BAND_BELOW, DETAIL_TOP, DOT_HALO, HEAD_LANE_FIRST, HEAD_LANE_GAP, LINK_HALF, LINK_HALF_W, LINK_HIT, LINK_OUTLINE, LINK_PILL_H, LINK_PILL_W, MERGE_CLEAR, MIN_GAP,
  graphColumns, linkEndX, linkHitBox, linkRoute, outlinePath, type LinkSpan, type Point,
} from './graphGeometry';

const SAMPLE_WIDTHS = [260, 300, 400, 1000];
/** Widths the RightPanel's side dock can take: its default 400, and narrow ones down to its 260 minimum. */
const LANE_FIRST = HEAD_LANE_FIRST + 52;
const LANE_GAP = HEAD_LANE_GAP + 52;

/** The lane y positions with optional open-detail heights, exactly as the component lays them out. */
function lanePositions(details: Readonly<Record<number, number>> = {}, count = 3): number[] {
  const out: number[] = [];
  let y = LANE_FIRST;
  for (let lane = 0; lane < count; lane += 1) {
    out.push(y);
    const height = details[lane];
    const extra = height === undefined ? 0 : Math.max(0, DETAIL_TOP + height + 8 - BAND_BELOW);
    y += LANE_GAP + extra;
  }
  return out;
}

describe('graph link geometry', () => {
  it('keeps every drawn part inside the canvas width at default, narrow and wide widths', () => {
    for (const width of SAMPLE_WIDTHS) {
      for (const laneCount of [0, 1, 2, 3]) {
        const cols = graphColumns({ width, laneCount, laneHead: true, envRows: true });
        // A picked Propose or Archive halo reaches DOT_HALO past its dot, so both edges keep their room.
        expect(cols.x.propose - DOT_HALO, `width ${width}, ${laneCount} lanes`).toBeGreaterThanOrEqual(0);
        expect(cols.x.archive + DOT_HALO, `width ${width}, ${laneCount} lanes`).toBeLessThanOrEqual(cols.x.total);
        expect(cols.bandLeft).toBeGreaterThanOrEqual(0);
        expect(cols.bandLeft + cols.bandWidth).toBeLessThanOrEqual(cols.x.total);
        // Where the columns can still tighten to fit the panel they do; only at the minimum gap does it scroll.
        expect(cols.x.total <= width || cols.gap === MIN_GAP, `width ${width}, ${laneCount} lanes`).toBe(true);
      }
    }
  });

  it('places the pill halves side by side in the Link column, clear of CI and Merge', () => {
    expect(LINK_HALF).toEqual({ local: -LINK_HALF_W / 2, k8s: LINK_HALF_W / 2 });
    expect(LINK_PILL_W).toBe(LINK_HALF_W * 2 + 2);
    expect(LINK_PILL_H).toBe(20);
    for (const width of SAMPLE_WIDTHS) {
      for (const laneCount of [1, 2, 3]) {
        const cols = graphColumns({ width, laneCount, laneHead: true, envRows: true });
        const linkX = cols.x.dots[4]!;
        const pillLeft = linkX - LINK_PILL_W / 2;
        const pillRight = linkX + LINK_PILL_W / 2;
        // The CI dot's halo and label stay clear of the pill's left half; Merge's label and halo clear of its right half.
        expect(linkX - pillLeft, `width ${width}, ${laneCount} lanes`).toBeGreaterThan(0);
        expect(cols.x.dots[3]! + DOT_HALO).toBeLessThanOrEqual(pillLeft);
        expect(cols.x.dots[5]! - MERGE_CLEAR).toBeGreaterThanOrEqual(pillRight);
        expect(linkEndX(cols, 'local')).toBe(pillLeft + 1 + LINK_HALF_W / 2);
        expect(linkEndX(cols, 'k8s')).toBe(pillRight - 1 - LINK_HALF_W / 2);
      }
    }
  });

  it('draws one direct line from a half centre to the same half centre on the other lane, with no shelves or gutter', () => {
    const cols = graphColumns({ width: 400, laneCount: 3, laneHead: true, envRows: true });
    const lanesY = lanePositions();
    const spans: LinkSpan[] = [{ fromLane: 0, toLane: 1 }, { fromLane: 2, toLane: 0 }, { fromLane: 1, toLane: 2 }];
    for (const env of ['local', 'k8s'] as const) {
      for (const span of spans) {
        const route = linkRoute(cols, span, env, lanesY);
        expect(route.endX).toBe(linkEndX(cols, env));
        expect(route.from).toEqual({ x: linkEndX(cols, env), y: lanesY[span.fromLane] });
        expect(route.to).toEqual({ x: linkEndX(cols, env), y: lanesY[span.toLane] });
        // Straight: the two endpoints only, at the same x, from one lane's branch line to the other's.
        expect(route.points).toEqual([route.from, route.to]);
        expect(route.from.x).toBe(route.to.x);
        expect(route.from.y).toBe(lanesY[span.fromLane]);
        expect(route.to.y).toBe(lanesY[span.toLane]);
      }
    }
    // The Local half is left of the K8s half, so the two environment lines never share an x.
    expect(linkEndX(cols, 'local')).toBeLessThan(linkEndX(cols, 'k8s'));
    expect(linkEndX(cols, 'k8s') - linkEndX(cols, 'local')).toBe(LINK_HALF_W);
  });

  it('hugs the direct line with the picked outline and lays the hit strip along the whole segment', () => {
    const cols = graphColumns({ width: 400, laneCount: 3, laneHead: true, envRows: true });
    const lanesY = lanePositions({ 1: 90 });
    const route = linkRoute(cols, { fromLane: 0, toLane: 2 }, 'local', lanesY);
    const outline = outlinePath(route.points, LINK_OUTLINE);
    const points = [...outline.matchAll(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)].map((match) => ({ x: Number(match[1]), y: Number(match[2]) }));
    expect(points.length).toBeGreaterThan(0);
    expect(Math.min(...points.map((point) => point.x))).toBeGreaterThanOrEqual(route.endX - LINK_OUTLINE);
    expect(Math.max(...points.map((point) => point.x))).toBeLessThanOrEqual(route.endX + LINK_OUTLINE);
    expect(Math.min(...points.map((point) => point.y))).toBeLessThanOrEqual(lanesY[0]! - LINK_OUTLINE);
    expect(Math.max(...points.map((point) => point.y))).toBeGreaterThanOrEqual(lanesY[2]! + LINK_OUTLINE);
    expect(outline.endsWith('Z')).toBe(true);
    expect(outline).not.toMatch(/NaN|undefined/);
    // The hit strip is a rectangle along the segment: width is its length, thickness is LINK_HIT, angle points to the end.
    const hit = linkHitBox(route);
    expect(hit).toMatchObject({ left: route.endX, top: route.from.y - LINK_HIT / 2, width: route.to.y - route.from.y, height: LINK_HIT });
    expect(hit.angle).toBeCloseTo(90);
    const up = linkHitBox(linkRoute(cols, { fromLane: 2, toLane: 0 }, 'k8s', lanesY));
    expect(up).toMatchObject({ left: linkEndX(cols, 'k8s'), top: lanesY[2]! - LINK_HIT / 2, width: lanesY[2]! - lanesY[0]!, height: LINK_HIT });
    expect(up.angle).toBeCloseTo(-90);
    // A diagonal segment (if two lanes ever differ in x) keeps its own length and angle.
    const from: Point = { x: 10, y: 10 };
    const to: Point = { x: 40, y: 50 };
    const diagonal = linkHitBox({ endX: 0, from, to, points: [from, to] });
    expect(diagonal.width).toBeCloseTo(50);
    expect(diagonal.angle).toBeCloseTo((Math.atan2(40, 30) * 180) / Math.PI);
    expect(diagonal.left).toBe(10);
    expect(diagonal.top).toBe(10 - LINK_HIT / 2);
  });
});
