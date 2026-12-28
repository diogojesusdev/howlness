import type { ChangeRepos, PullRequest } from '@howlness/protocol';

/** The graph is read this often while CI of a shown pull request is running or failing: a re-run turns green within a tick or two. */
export const CI_FAST_POLL_MS = 15_000;
/** And this often when every shown pull request is settled, or there is none: only something new (a push) changes it. */
export const CI_SETTLED_POLL_MS = 90_000;
/** A read this recent is not repeated when the window comes back to the front. */
export const CI_FOCUS_REFRESH_MIN_MS = 5_000;

/** True while the CI of an open pull request is moving: some check runs, or some failed (it may be re-run). */
export const prInFlux = (pr: Pick<PullRequest, 'state' | 'checks'> | null | undefined): boolean =>
  !!pr && pr.state.toUpperCase() === 'OPEN' && ((pr.checks?.pending ?? 0) > 0 || (pr.checks?.failing ?? 0) > 0);

/** True when any pull request of the change's repos (and the store's own) is in flux. */
export const changeCiInFlux = (repos: Pick<ChangeRepos, 'repos' | 'store'> | null | undefined): boolean =>
  !!repos && (prInFlux(repos.store.pr) || repos.repos.some((target) => prInFlux(target.pr)));

/** How long to wait before the next GitHub read of the graph. */
export const graphPollMs = (repos: Pick<ChangeRepos, 'repos' | 'store'> | null | undefined): number =>
  changeCiInFlux(repos) ? CI_FAST_POLL_MS : CI_SETTLED_POLL_MS;

/** Whether a read should run now because the window came back: not when one just ran. */
export const shouldRefreshOnReturn = (lastReadAt: number, now: number): boolean => now - lastReadAt >= CI_FOCUS_REFRESH_MIN_MS;
