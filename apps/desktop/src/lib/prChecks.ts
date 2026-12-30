import type { ReviewPrDetails } from '@howlness/protocol';

export type PrCheck = ReviewPrDetails['checks'][number];

const OK = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const WAITING = new Set(['PENDING', 'IN_PROGRESS', 'QUEUED', 'EXPECTED', 'WAITING', 'REQUESTED']);

/** The checks that failed: anything GitHub did not pass, skip or still run (failure, error, cancelled, timed out…). */
export function failingChecks(checks: readonly PrCheck[]): PrCheck[] {
  return checks.filter((check) => {
    const state = check.state.toUpperCase();
    return !OK.has(state) && !WAITING.has(state);
  });
}

/** GitHub's state word as a reader says it: `TIMED_OUT` → "timed out". */
export function checkStateLabel(state: string): string {
  return state.toLowerCase().replace(/_/g, ' ');
}

/** The pull request a GitHub address names (`https://host/owner/repo/pull/21`), or null. */
export function prTargetFromUrl(url: string | null | undefined): { kind: 'pr'; host: string; repo: string; number: number } | null {
  const found = /^https?:\/\/([^/\s]+)\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#]|$)/i.exec(url ?? '');
  return found ? { kind: 'pr', host: found[1]!.toLowerCase(), repo: found[2]!, number: Number(found[3]) } : null;
}

/** Only web addresses open externally; anything else a CI system reports is not offered as a link. */
export function checkLink(check: PrCheck): string | null {
  return check.url && /^https?:\/\//i.test(check.url) ? check.url : null;
}
