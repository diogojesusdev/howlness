import { describe, expect, it } from 'vitest';
import {
  BAND_BELOW, DOT_HALO, HEAD_LANE_FIRST, HEAD_LANE_GAP, HEAD_BELOW, LINK_HALF, LINK_HALF_W, LINK_OUTLINE, LINK_PILL_H, LINK_PILL_W, LINK_SPACING, MERGE_CLEAR, MIN_GAP, SHELF_TOP,
  detailTop, belowBase, graphColumns, insideBox, laneHeadBox, linkEndX, linkGutterX, linkRoute, linkShelfLevels,
  outlinePath, roundedPath, shelfClear, type LinkSpan, type Point,
} from './graphGeometry';

const SAMPLE_WIDTHS = [260, 300, 400, 1000];
/** Widths the RightPanel's side dock can take: its default 400, and narrow ones down to its 260 minimum. */
const LANE_FIRST = HEAD_LANE_FIRST + 52;
const LANE_GAP = HEAD_LANE_GAP + 52;

/** The lane y positions (with optional open-detail heights), exactly as the component lays them out. */
function lanePositions(levels: ReadonlyArray<ReadonlyMap<number, number>>, details: Readonly<Record<number, number>> = {}): number[] {
  const out: number[] = [];
  let y = LANE_FIRST;
  for (let lane = 0; lane < levels.length; lane += 1) {
    out.push(y);
    const count = levels[lane]!.size;
    const height = details[lane];
    const extra = height === undefined ? 0 : Math.max(0, detailTop(count) + height + 8 - belowBase(count));
    y += LANE_GAP + (belowBase(count) - BAND_BELOW) + extra;
  }
  return out;
}

/** Whether an axis-aligned route segment crosses a lane head's box. */
function crossesHead(a: Point, b: Point, box: { left: number; right: number; top: number; bottom: number }): boolean {
  const left = Math.min(a.x, b.x);
  const right = Math.max(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const bottom = Math.max(a.y, b.y);
  return left < box.right && right > box.left && top < box.bottom && bottom > box.top;
}

describe('graph link corridor', () => {
  it('keeps every link gutter column right of the lane head at default, narrow and wide widths', () => {
    for (const width of SAMPLE_WIDTHS) {
      for (const laneCount of [1, 2, 3]) {
        for (const laneHead of [true]) {
          const cols = graphColumns({ width, laneCount, laneHead, envRows: true, linkCount: 8 });
          for (let index = 0; index < 8; index += 1) {
            expect(linkGutterX(cols, index), `width ${width}, ${laneCount} lanes, link ${index}`).toBeGreaterThan(cols.headRight);
            expect(linkGutterX(cols, index)).toBe(linkGutterX(cols, 0) + index * LINK_SPACING);
          }
          // The last link's selected outline still fits inside the drawing (no clipping at the right edge).
          expect(linkGutterX(cols, 7) + LINK_OUTLINE).toBeLessThanOrEqual(cols.x.total);
          // Where the columns can still tighten to fit the panel they do; only at the minimum gap does it scroll.
          expect(cols.x.total <= width || cols.gap === MIN_GAP, `width ${width}, ${laneCount} lanes`).toBe(true);
        }
      }
    }
  });

  it('keeps every drawn part inside the canvas width, halos and gutter outlines included', () => {
    for (const width of SAMPLE_WIDTHS) {
      for (const laneCount of [0, 1, 2, 3]) {
        for (const linkCount of [0, 2, 8]) {
          const cols = graphColumns({ width, laneCount, laneHead: true, envRows: true, linkCount });
          // A picked Propose or Archive halo reaches DOT_HALO past its dot, so both edges keep their room.
          expect(cols.x.propose - DOT_HALO, `width ${width}, ${laneCount} lanes`).toBeGreaterThanOrEqual(0);
          expect(cols.x.archive + DOT_HALO, `width ${width}, ${laneCount} lanes`).toBeLessThanOrEqual(cols.x.total);
          expect(cols.bandLeft).toBeGreaterThanOrEqual(0);
          expect(cols.bandLeft + cols.bandWidth).toBeLessThanOrEqual(cols.x.total);
          if (linkCount) expect(linkGutterX(cols, linkCount - 1) + LINK_OUTLINE).toBeLessThanOrEqual(cols.x.total);
        }
      }
    }
  });

  it('routes every link line clear of every lane head, with shelves below the labels', () => {
    const spanSets: LinkSpan[][] = [
      [{ fromLane: 0, toLane: 1 }, { fromLane: 0, toLane: 1 }],
      [{ fromLane: 1, toLane: 0 }, { fromLane: 1, toLane: 0 }, { fromLane: 2, toLane: 0 }, { fromLane: 2, toLane: 0 }, { fromLane: 1, toLane: 2 }],
      [{ fromLane: 0, toLane: 1 }, { fromLane: 1, toLane: 0 }, { fromLane: 2, toLane: 1 }, { fromLane: 2, toLane: 0 }, { fromLane: 0, toLane: 2 }, { fromLane: 1, toLane: 2 }],
      [
        ...Array.from({ length: 4 }, () => ({ fromLane: 0, toLane: 1 })),
        ...Array.from({ length: 4 }, () => ({ fromLane: 2, toLane: 0 })),
      ],
    ];
    for (const width of SAMPLE_WIDTHS) {
      for (const spans of spanSets) {
        const laneCount = spans.reduce((top, span) => Math.max(top, span.fromLane, span.toLane), 0) + 1;
        const cols = graphColumns({ width, laneCount, laneHead: true, envRows: true, linkCount: spans.length });
        const levels = linkShelfLevels(spans);
        const lanesY = lanePositions(levels);
        const heads = lanesY.map((y) => laneHeadBox(cols, y, true, true)!);
        for (const box of heads) expect(box.right).toBeLessThanOrEqual(cols.x.total);
        spans.forEach((span, index) => {
          const env = index % 2 === 0 ? 'local' : 'k8s';
          const route = linkRoute(cols, index, span, LINK_HALF[env], lanesY, levels);
          // Gutter and shelves never enter a head box.
          for (const head of heads) {
            for (let i = 0; i < route.points.length - 1; i += 1) {
              const a = route.points[i]!;
              const b = route.points[i + 1]!;
              expect(crossesHead(a, b, head), `width ${width}, link ${index} (${a.x},${a.y})→(${b.x},${b.y}) crosses a head`).toBe(false);
              expect(insideBox(head, a)).toBe(false);
              expect(insideBox(head, b)).toBe(false);
            }
          }
          // Both shelves (and their picked outlines) sit below the step labels and inside the lane's reserved room.
          for (const [lane, shelf] of [[span.fromLane, route.fromShelf], [span.toLane, route.toShelf]] as const) {
            expect(shelf).toBeGreaterThan(lanesY[lane]! + 21);
            expect(shelf + LINK_OUTLINE).toBeLessThanOrEqual(lanesY[lane]! + belowBase(levels[lane]!.size));
          }
          // The line leaves and meets its lane at the centre of that environment's pill half, both at the lane's height.
          expect(route.endX).toBe(linkEndX(cols, env));
          expect(route.fromY).toBe(lanesY[span.fromLane]);
          expect(route.toY).toBe(lanesY[span.toLane]);
          expect(route.points[0]).toEqual({ x: route.endX, y: route.fromY });
          expect(route.points[route.points.length - 1]).toEqual({ x: route.endX, y: route.toY });
        });
      }
    }
  });

  it('stays clear of the lane heads with an open detail and lanes pushed down', () => {
    const spans: LinkSpan[] = [{ fromLane: 0, toLane: 1 }, { fromLane: 0, toLane: 1 }, { fromLane: 2, toLane: 0 }, { fromLane: 1, toLane: 2 }];
    const cols = graphColumns({ width: 400, laneCount: 3, laneHead: true, envRows: true, linkCount: spans.length });
    const levels = linkShelfLevels(spans);
    const lanesY = lanePositions(levels, { 0: 140, 2: 70 });
    const heads = lanesY.map((y) => laneHeadBox(cols, y, true, true)!);
    spans.forEach((span, index) => {
      const route = linkRoute(cols, index, span, LINK_HALF.k8s, lanesY, levels);
      // The shelves sit below the labels; the detail opens below the shelves, never where the route runs.
      for (const lane of [span.fromLane, span.toLane]) {
        const shelf = lane === span.fromLane ? route.fromShelf : route.toShelf;
        expect(shelf).toBeLessThanOrEqual(lanesY[lane]! + detailTop(levels[lane]!.size));
      }
      for (const head of heads) {
        for (let i = 0; i < route.points.length - 1; i += 1) {
          expect(crossesHead(route.points[i]!, route.points[i + 1]!, head)).toBe(false);
        }
      }
    });
  });

  it('orders a lane\'s shelves so its stubs and shelves never cross', () => {
    const spans: LinkSpan[] = [{ fromLane: 0, toLane: 1 }, { fromLane: 0, toLane: 1 }, { fromLane: 0, toLane: 1 }];
    const levels = linkShelfLevels(spans);
    // The farther-right stub column takes the top shelf; the leftmost takes the lowest.
    expect([0, 1, 2].map((index) => levels[0]!.get(index))).toEqual([2, 1, 0]);
    expect(levels[0]!.get(0)).toBe(2);
    expect(shelfClear(0)).toBe(0);
    expect(shelfClear(2)).toBeGreaterThan(shelfClear(1));
    expect(detailTop(0)).toBeLessThan(detailTop(1));
    expect(detailTop(2)).toBeGreaterThanOrEqual(SHELF_TOP + 8 + LINK_OUTLINE);
  });

  it('keeps the link outline and rounded path in the drawing coordinates', () => {
    const route = roundedPath([{ x: 0, y: 0 }, { x: 0, y: 20 }, { x: 30, y: 20 }], 4);
    expect(route).toMatch(/^M0 0L0 16Q0 20 4 20L30 20$/);
    expect(route).not.toMatch(/NaN|undefined/);
    // A straight vertical line gets a flat-capped outline 4px either side and past both ends.
    expect(outlinePath([{ x: 0, y: 0 }, { x: 0, y: 20 }], 4)).toBe('M-4 -4L-4 24L4 24L4 -4Z');
    // The picked outline stays close to the route: bounded box around the link's points, not a huge rectangle.
    const points = [{ x: 10, y: 10 }, { x: 10, y: 30 }, { x: 50, y: 30 }, { x: 50, y: 50 }];
    const outline = outlinePath(points, LINK_OUTLINE);
    const numbers = [...outline.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(10 - LINK_OUTLINE);
    expect(Math.max(...numbers)).toBeLessThanOrEqual(50 + LINK_OUTLINE);
    expect(outline.endsWith('Z')).toBe(true);
    expect(outline).not.toMatch(/NaN|undefined/);
  });

  it('places the pill halves side by side in the Link column, clear of CI and Merge', () => {
    expect(LINK_HALF).toEqual({ local: -LINK_HALF_W / 2, k8s: LINK_HALF_W / 2 });
    expect(LINK_PILL_W).toBe(LINK_HALF_W * 2 + 2);
    expect(LINK_PILL_H).toBe(20);
    for (const width of SAMPLE_WIDTHS) {
      for (const laneCount of [1, 2, 3]) {
        const cols = graphColumns({ width, laneCount, laneHead: true, envRows: true, linkCount: 2 });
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

  it('ends the lane head clear of the gutter even with a narrow panel clamp', () => {
    for (const width of [260, 300, 400]) {
      const cols = graphColumns({ width, laneCount: 3, laneHead: true, envRows: true, linkCount: 2 });
      const head = laneHeadBox(cols, 400, true, true)!;
      expect(head.right).toBe(cols.headRight);
      expect(head.bottom).toBe(400 - HEAD_BELOW);
      expect(cols.gutterStart).toBeGreaterThan(head.right);
    }
  });
});
