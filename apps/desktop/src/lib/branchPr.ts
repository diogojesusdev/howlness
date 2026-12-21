import type { PullRequest, SessionSummary } from '@howlness/protocol';

/** What the session header's branch chip needs once its branch has a pull request. */
export interface BranchPrLink {
  number: number;
  /** The marker shown beside the branch name: `PR #22`. */
  marker: string;
  /** Tooltip and accessible name of the chip: `Open PR #22 on GitHub`. */
  title: string;
  url: string;
}

/**
 * The lookup path of a session branch's pull request. Keyed by the branch as well as the session, so a checkout that
 * switched to another branch asks again instead of reusing the cached answer of the branch it was on. Null when the
 * session has no branch to look up.
 */
export const sessionPrPath = (session: Pick<SessionSummary, 'id' | 'branch'>): string | null =>
  session.branch ? `/api/sessions/${encodeURIComponent(session.id)}/pr?branch=${encodeURIComponent(session.branch)}` : null;

/**
 * The link the session header's branch chip gains when the lookup found the branch's pull request. Without a branch
 * or a PR the chip stays the plain branch label it always was: no link, no marker.
 */
export function branchPrLink(session: Pick<SessionSummary, 'branch'> | null | undefined, pr: PullRequest | null | undefined): BranchPrLink | null {
  if (!session?.branch || !pr || !Number.isInteger(pr.number) || pr.number <= 0 || !pr.url) return null;
  return { number: pr.number, marker: `PR #${pr.number}`, title: `Open PR #${pr.number} on GitHub`, url: pr.url };
}
