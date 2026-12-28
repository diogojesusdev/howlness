/** What a review, a pull request and a Jira item cost (ADR-0065): Copilot is counted in credits, other backends in dollars. */
import type { Review, ReviewCost, ReviewGroup } from '@howlness/protocol';
import { fmtCredits, fmtUsdCents } from './format';

const credits = (cost: ReviewCost | null | undefined) => cost?.credits ?? 0;
const usd = (cost: ReviewCost | null | undefined) => cost?.usd ?? 0;

/** Short enough for a row or a chip: "12.4 cr", "$0.42", or both when sessions ran on both. Empty when nothing was spent. */
export function costLabel(cost: ReviewCost | null | undefined): string {
  const parts: string[] = [];
  if (credits(cost) > 0) parts.push(`${credits(cost) >= 100 ? Math.round(credits(cost)) : Math.round(credits(cost) * 10) / 10} cr`);
  if (usd(cost) > 0) parts.push(fmtUsdCents(usd(cost)));
  return parts.join(' · ');
}

/** The same in full for a tooltip, saying what it counts. */
export function costTitle(cost: ReviewCost | null | undefined, what: string): string {
  const parts = [credits(cost) > 0 ? fmtCredits(credits(cost)) : '', usd(cost) > 0 ? fmtUsdCents(usd(cost)) : ''].filter(Boolean);
  return parts.length ? `${what}: ${parts.join(' · ')}. Deleted sessions are counted too.` : `${what}: nothing yet`;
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
