import type { PullRequest } from '@howlness/protocol';

/** How long a settled pull request (all checks passed, merged, closed) is kept before GitHub is asked again. */
export const PR_SETTLED_TTL_MS = 30_000;
/** A branch with no pull request yet: a push and "open PR" should show up soon. */
export const PR_NONE_TTL_MS = 15_000;
/**
 * An open pull request whose checks are running or failing: CI is changing, so the answer is kept only long enough
 * for the panels that ask together (the graph, the Code section, the report) to share one `gh` call.
 */
export const PR_IN_FLUX_TTL_MS = 8_000;

/** True while CI of an open pull request is still moving: something runs, or something failed and may be re-run. */
export const ciInFlux = (pr: Pick<PullRequest, 'state' | 'checks'> | null): boolean =>
  !!pr && pr.state.toUpperCase() === 'OPEN' && ((pr.checks?.pending ?? 0) > 0 || (pr.checks?.failing ?? 0) > 0);

/** How long to keep a branch's pull request lookup: short while its CI is in flux, longer once it is settled. */
export const prTtl = (pr: Pick<PullRequest, 'state' | 'checks'> | null): number =>
  !pr ? PR_NONE_TTL_MS : ciInFlux(pr) ? PR_IN_FLUX_TTL_MS : PR_SETTLED_TTL_MS;

/**
 * Runs `read` for `key` unless one is already running: every caller that arrives meanwhile gets the same answer, so
 * several panels asking at once cost one `gh` call.
 */
export function shared<T>(flights: Map<string, Promise<T>>, key: string, read: () => Promise<T>): Promise<T> {
  let flight = flights.get(key);
  if (!flight) {
    flight = read().finally(() => flights.delete(key));
    flights.set(key, flight);
  }
  return flight;
}
