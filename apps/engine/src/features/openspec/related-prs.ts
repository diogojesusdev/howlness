import type { RelatedPr, RelatedPrState, RelatedPrs } from '@howlness/protocol';
import type { PrStanding } from '../../github.js';
import type { OpenSpecState } from './state.js';
import { approvalFlag } from './report.js';

/**
 * The other pull requests a change depends on (the Related PRs section of the sidebar): kept per change in the
 * workspace's OpenSpec settings, added and removed by the user or by an agent (`openspec_related_pr_add/remove`),
 * and read from GitHub on demand. A failed read never drops an entry: the row keeps its ref and carries the error.
 */

export const MAX_RELATED_PRS = 20;
/** A GitHub read that takes longer is given up, so one slow PR does not hold the whole list. */
const READ_TIMEOUT_MS = 20_000;
const CHANGE_NAME = /^[\w.-]{1,120}$/;
const HOST = /^[a-z0-9][a-z0-9.-]*(?::\d{1,5})?$/i;
const REPO = /^[\w.-]+\/[\w.-]+$/;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

export const relatedPrKey = (pr: Pick<RelatedPr, 'host' | 'repo' | 'number'>): string => `${pr.host.toLowerCase()}/${pr.repo.toLowerCase()}#${pr.number}`;

/** A valid ref or null: host and owner/name are lower-cased on the host only, the number is a positive integer. */
export function relatedPrOf(value: unknown): RelatedPr | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const host = typeof raw.host === 'string' ? raw.host.trim().toLowerCase() : '';
  const repo = typeof raw.repo === 'string' ? raw.repo.trim().replace(/\.git$/, '') : '';
  const number = typeof raw.number === 'number' ? raw.number : typeof raw.number === 'string' && /^\d+$/.test(raw.number.trim()) ? Number(raw.number) : NaN;
  if (!HOST.test(host) || !REPO.test(repo) || !Number.isInteger(number) || number < 1 || number > 99_999_999) return null;
  return { host, repo, number, ...(raw.agent === true ? { agent: true } : {}) };
}

/** The per-change lists as saved: only well-named changes, valid refs, no duplicates, no empty lists. */
export function sanitizeRelatedPrs(value: unknown): Record<string, RelatedPr[]> {
  const out: Record<string, RelatedPr[]> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [change, list] of Object.entries(value as Record<string, unknown>)) {
    if (!CHANGE_NAME.test(change) || !Array.isArray(list)) continue;
    const seen = new Set<string>();
    const refs: RelatedPr[] = [];
    for (const item of list) {
      const ref = relatedPrOf(item);
      if (!ref || seen.has(relatedPrKey(ref))) continue;
      seen.add(relatedPrKey(ref));
      refs.push(ref);
    }
    if (refs.length) out[change] = refs.slice(0, MAX_RELATED_PRS);
  }
  return out;
}

/**
 * What an agent typed as a pull request: a URL (`https://host/owner/repo/pull/12`), `host/owner/repo#12`, or
 * `owner/repo#12` on `defaultHost` (the store's host).
 */
export function parseRelatedPr(text: string, defaultHost: string | null): RelatedPr | null {
  const value = String(text).trim();
  const url = /^https?:\/\/([^/\s]+)\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i.exec(value);
  if (url) return relatedPrOf({ host: url[1], repo: `${url[2]}/${url[3]}`, number: Number(url[4]) });
  const short = /^(?:([^/\s#]+)\/)?([^/\s#]+)\/([^/\s#]+)#(\d+)$/.exec(value);
  if (!short) return null;
  const host = short[1] ?? defaultHost;
  return host ? relatedPrOf({ host, repo: `${short[2]}/${short[3]}`, number: Number(short[4]) }) : null;
}

export interface RelatedPrSources {
  standing: (host: string, repo: string, number: number, fresh?: boolean) => Promise<PrStanding>;
  requiredApprovals?: (host: string, repo: string, base: string) => Promise<{ count: number | null; readable: boolean }>;
}

const reason = (error: unknown): string => (error instanceof Error ? error.message.split('\n').find((line) => line.trim()) ?? 'read failed' : String(error)).trim().slice(0, 160);

const within = <T>(promise: Promise<T>, label: string): Promise<T> => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`${label} took too long`)), READ_TIMEOUT_MS);
  timer.unref?.();
  promise.then(resolve, reject).finally(() => clearTimeout(timer));
});

const urlOf = (ref: RelatedPr) => `https://${ref.host}/${ref.repo}/pull/${ref.number}`;

/** One tracked PR's state; never throws: a failed read is the row's `error`. */
export async function readRelatedPr(ref: RelatedPr, sources: RelatedPrSources, options: { fresh?: boolean; now?: Date } = {}): Promise<RelatedPrState> {
  const readAt = (options.now ?? new Date()).toISOString();
  const empty: RelatedPrState = {
    ...ref, title: null, url: urlOf(ref), state: null, draft: false, base: null,
    approvals: null, requiredApprovals: null, approval: null, behindBy: null, conflict: null, readAt, error: null,
  };
  let standing: PrStanding;
  try {
    standing = await within(sources.standing(ref.host, ref.repo, ref.number, options.fresh), 'Reading the pull request');
  } catch (error) {
    return { ...empty, error: reason(error) };
  }
  const open = standing.state === 'OPEN';
  let required: number | null = null;
  let requiredKnown = false;
  // Missing admin access is not a problem to report, but it is not "none required" either: the row then says the
  // settings could not be read.
  if (open && standing.base && sources.requiredApprovals) {
    const rules = await within(sources.requiredApprovals(ref.host, ref.repo, standing.base), 'Reading the review rules').catch(() => null);
    required = rules?.count ?? null;
    requiredKnown = rules?.readable === true;
  }
  const approval = open
    ? approvalFlag({
      number: standing.number, title: standing.title, url: standing.url, state: standing.state, draft: standing.draft,
      review: null, approvals: standing.approvals, requiredApprovals: required, requiredApprovalsKnown: requiredKnown,
    })
    : null;
  return {
    ...empty,
    title: standing.title,
    url: standing.url,
    state: standing.state,
    draft: standing.draft,
    base: standing.base,
    approvals: standing.approvals,
    requiredApprovals: required,
    requiredApprovalsKnown: requiredKnown,
    approval,
    behindBy: open ? standing.behindBy : null,
    conflict: open ? standing.conflict : null,
  };
}

/** "Related pull requests" as text for `openspec_status` (PRs as chip links), or '' when none are tracked. */
export function relatedPrsText(states: RelatedPrState[]): string {
  if (!states.length) return '';
  const lines = states.map((pr) => {
    const label = `${pr.repo}#${pr.number}`;
    const link = `[${label}](${pr.url}${pr.title ? ` "${pr.title.replace(/"/g, "'")}"` : ''})`;
    if (pr.error) return `- ${link}: could not be read (${pr.error})`;
    const bits = [(pr.state ?? 'unknown').toLowerCase()];
    if (pr.state === 'OPEN') {
      if (pr.draft) bits.push('draft');
      // First of the open-PR facts: nothing else about it matters until the conflicts are resolved.
      if (pr.conflict) bits.push(`conflicts with ${pr.base ?? 'its base'}`);
      if (pr.approval) bits.push(pr.approval.text);
      if (pr.behindBy) bits.push(`${pr.behindBy} behind ${pr.base ?? 'its base'}`);
      else if (pr.behindBy === 0) bits.push('up to date with its base');
    }
    return `- ${link}: ${bits.join(' · ')}`;
  });
  return `Related pull requests this change depends on:\n${lines.join('\n')}`;
}

/** The tracked list of every change, and the reads of it. */
export class RelatedPrTracker {
  #state: Pick<OpenSpecState, 'relatedPrs' | 'setRelatedPrs'>;
  #sources: RelatedPrSources;

  constructor(options: { state: Pick<OpenSpecState, 'relatedPrs' | 'setRelatedPrs'>; sources: RelatedPrSources }) {
    this.#state = options.state;
    this.#sources = options.sources;
  }

  list(scopeId: string, change: string): RelatedPr[] {
    return this.#state.relatedPrs(scopeId, change);
  }

  /** The state of every tracked PR of a change, read side by side. */
  async read(scopeId: string, change: string, options: { fresh?: boolean } = {}): Promise<RelatedPrs> {
    const refs = this.list(scopeId, change);
    return { change, prs: await Promise.all(refs.map((ref) => readRelatedPr(ref, this.#sources, options))) };
  }

  /** Tracks a PR (a duplicate is kept once). The PR must be readable, so a typo does not become a dead row. Throws with a status. */
  async add(scopeId: string, change: string, input: unknown, by: 'user' | 'agent' = 'user'): Promise<RelatedPrState> {
    const ref = relatedPrOf(input);
    if (!ref) throw fail('Give the pull request as host, owner/name and a number.');
    const before = this.list(scopeId, change);
    const existing = before.find((item) => relatedPrKey(item) === relatedPrKey(ref));
    if (!existing && before.length >= MAX_RELATED_PRS) throw fail(`A change tracks at most ${MAX_RELATED_PRS} related pull requests.`, 409);
    const state = await readRelatedPr(ref, this.#sources, { fresh: true });
    if (state.error && !existing) throw fail(`${ref.repo}#${ref.number} could not be read: ${state.error}`, 404);
    if (!existing) this.#state.setRelatedPrs(scopeId, change, [...before, { host: ref.host, repo: ref.repo, number: ref.number, ...(by === 'agent' ? { agent: true } : {}) }]);
    return state;
  }

  /** Stops tracking a PR. An agent can only drop the ones it added; returns false when it was not tracked. */
  remove(scopeId: string, change: string, input: unknown, by: 'user' | 'agent' = 'user'): { removed: boolean; kept?: boolean } {
    const ref = relatedPrOf(input);
    if (!ref) throw fail('Give the pull request as host, owner/name and a number.');
    const before = this.list(scopeId, change);
    const found = before.find((item) => relatedPrKey(item) === relatedPrKey(ref));
    if (!found) return { removed: false };
    if (by === 'agent' && !found.agent) return { removed: false, kept: true };
    this.#state.setRelatedPrs(scopeId, change, before.filter((item) => item !== found));
    return { removed: true };
  }
}
