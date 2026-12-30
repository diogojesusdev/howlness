/** What a review, a pull request and a Jira item cost. */
import type { Review, ReviewCost, ReviewGroup } from '@howlness/protocol';
import { fmtUsdCents, totalUsd } from './format';

const credits = (cost: ReviewCost | null | undefined) => cost?.credits ?? 0;
const usd = (cost: ReviewCost | null | undefined) => cost?.usd ?? 0;

/** Short enough for a row or a chip. Empty when nothing was spent. */
export function costLabel(cost: ReviewCost | null | undefined): string {
  const total = totalUsd(usd(cost), credits(cost));
  return total > 0 ? fmtUsdCents(total) : '';
}

/** The same in full for a tooltip, saying what it counts. */
export function costTitle(cost: ReviewCost | null | undefined, what: string): string {
  const label = costLabel(cost);
  return label ? `${what}: ${label}. Deleted sessions are counted too.` : `${what}: nothing yet`;
}

export function sumCosts(costs: ReadonlyArray<ReviewCost | null | undefined>): ReviewCost | null {
  let dollars = 0;
  let cr = 0;
  for (const cost of costs) {
    dollars += usd(cost);
    cr += credits(cost);
  }
  return dollars > 0 || cr > 0 ? { usd: Math.round(dollars * 1e6) / 1e6, ...(cr > 0 ? { credits: Math.round(cr * 1e3) / 1e3 } : {}) } : null;
}

/**
 * A Jira item's total: each review once (its own cost already holds all its sessions, so a review that is also in a group
 * is not counted twice), plus what the groups' comparing sessions cost.
 */
export function jiraCost(reviews: ReadonlyArray<Pick<Review, 'id' | 'cost'>>, groups: ReadonlyArray<Pick<ReviewGroup, 'cost'>>): ReviewCost | null {
  const distinct = new Map(reviews.map((review) => [review.id, review.cost]));
  return sumCosts([...distinct.values(), ...groups.map((group) => group.cost)]);
}
