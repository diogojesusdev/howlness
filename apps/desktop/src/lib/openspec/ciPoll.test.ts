import { describe, expect, it } from 'vitest';
import type { PullRequest } from '@howlness/protocol';
import { changeCiInFlux, CI_FAST_POLL_MS, CI_SETTLED_POLL_MS, graphPollMs, prInFlux, shouldRefreshOnReturn } from './ciPoll';

const pr = (state: string, checks?: { passing?: number; failing?: number; pending?: number }): PullRequest => ({
  number: 1, title: 't', url: 'u', draft: false, state,
  ...(checks ? { checks: { passing: 0, failing: 0, pending: 0, ...checks } } : {}),
});
const repos = (prs: Array<PullRequest | null>, store: PullRequest | null = null) => ({
  repos: prs.map((value) => ({ pr: value })) as never,
  store: { pr: store } as never,
});

describe('how often the graph reads GitHub', () => {
  it('is fast while an open pull request has checks running or failing', () => {
    expect(prInFlux(pr('OPEN', { pending: 1 }))).toBe(true);
    expect(prInFlux(pr('OPEN', { failing: 2, passing: 3 }))).toBe(true);
    expect(graphPollMs(repos([pr('OPEN', { passing: 4 }), pr('OPEN', { failing: 1 })]))).toBe(CI_FAST_POLL_MS);
  });

  it('is slow when everything is settled, merged, closed or without a pull request', () => {
    expect(prInFlux(pr('OPEN', { passing: 5 }))).toBe(false);
    expect(prInFlux(pr('OPEN'))).toBe(false);
    expect(prInFlux(pr('MERGED', { failing: 1 }))).toBe(false);
    expect(prInFlux(pr('CLOSED', { pending: 1 }))).toBe(false);
    expect(prInFlux(null)).toBe(false);
    expect(graphPollMs(repos([pr('OPEN', { passing: 2 }), null]))).toBe(CI_SETTLED_POLL_MS);
    expect(graphPollMs(null)).toBe(CI_SETTLED_POLL_MS);
  });

  it('also follows the store\'s own pull request', () => {
    expect(changeCiInFlux(repos([null], pr('OPEN', { pending: 2 })))).toBe(true);
  });

  it('goes back to slow once the failing checks turned green', () => {
    expect(graphPollMs(repos([pr('OPEN', { failing: 2 })]))).toBe(CI_FAST_POLL_MS);
    expect(graphPollMs(repos([pr('OPEN', { passing: 5 })]))).toBe(CI_SETTLED_POLL_MS);
  });

  it('reads again on return only when the last read is a few seconds old', () => {
    expect(shouldRefreshOnReturn(1_000, 2_000)).toBe(false);
    expect(shouldRefreshOnReturn(1_000, 7_000)).toBe(true);
  });
});
