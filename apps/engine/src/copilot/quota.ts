import type { CopilotQuota } from '@howlness/protocol';
import { ghApiJson } from '../github.js';

/**
 * The Copilot account's monthly premium quota. ACP (the CLI's wire) carries no account data, so this is read from
 * GitHub's `copilot_internal/user` through `gh`, which already holds the login: no token passes through howlness.
 * It is cached, refreshed at most every few minutes and after a turn, and every failure leaves the last value alone.
 */

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** The `premium_interactions` snapshot of a `copilot_internal/user` answer; null when it is missing or has no usable figure. */
export function parseQuota(raw: unknown, now: Date = new Date()): CopilotQuota | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as { quota_snapshots?: Record<string, unknown>; quota_reset_date?: unknown; quota_reset_date_utc?: unknown };
  const snapshot = body.quota_snapshots?.premium_interactions;
  if (!snapshot || typeof snapshot !== 'object') return null;
  const quota = snapshot as Record<string, unknown>;
  const resetsAt = typeof body.quota_reset_date_utc === 'string' && body.quota_reset_date_utc
    ? body.quota_reset_date_utc
    : typeof body.quota_reset_date === 'string' && body.quota_reset_date ? body.quota_reset_date : null;
  const fetchedAt = now.toISOString();
  if (quota.unlimited === true) {
    return { percentLeft: null, unlimited: true, used: null, total: null, resetsAt, fetchedAt };
  }
  const total = num(quota.entitlement);
  const left = num(quota.remaining) ?? num(quota.quota_remaining);
  const used = num(quota.credits_used) ?? (total !== null && left !== null ? Math.max(0, total - left) : null);
  const reported = num(quota.percent_remaining);
  const computed = total && total > 0 && left !== null ? (left / total) * 100 : null;
  const percent = reported ?? computed;
  if (percent === null) return null;
  return {
    percentLeft: round1(Math.min(100, Math.max(0, percent))),
    unlimited: false,
    used,
    total: total && total > 0 ? total : null,
    resetsAt,
    fetchedAt,
  };
}

/** `https://acme.ghe.com/` and `acme.ghe.com` are the same host. */
const bareHost = (host: string): string => host.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');

export interface QuotaMeterOptions {
  /** The GitHub host the Copilot CLI is signed in to, or null when nobody is signed in or the backend is not Copilot. */
  host: () => string | null;
  onChange: (quota: CopilotQuota | null) => void;
  /** Reads the raw `copilot_internal/user` body; replaced in tests. */
  fetchUser?: (host: string) => Promise<unknown>;
  now?: () => number;
  /** A cached value younger than this is not read again by `touch`. */
  ttlMs?: number;
  /** After a turn, the shortest gap between two reads. */
  minGapMs?: number;
}

export class CopilotQuotaMeter {
  #options: QuotaMeterOptions;
  #quota: CopilotQuota | null = null;
  #lastAttempt = 0;
  #inflight: Promise<void> | null = null;
  /** The host the cached figure was read for: a different host (signed in, out or to another account) is read at once. */
  #cacheHost: string | null = null;

  constructor(options: QuotaMeterOptions) {
    this.#options = options;
  }

  cached(): CopilotQuota | null {
    return this.#quota;
  }

  /**
   * Starts a background read when the figure is missing for the signed-in host, the cached one is old, or the last
   * read failed a moment ago; never waits and never throws.
   */
  touch(): void {
    if (this.#inflight) return;
    const host = this.#options.host();
    if (host !== this.#cacheHost || this.#due(this.#quota ? this.#options.ttlMs ?? 5 * 60_000 : this.#options.minGapMs ?? 20_000)) void this.refresh();
  }

  /** A turn ended: the figure moved, so read it again unless it was read a moment ago. */
  afterTurn(): void {
    if (this.#due(this.#options.minGapMs ?? 20_000)) void this.refresh();
  }

  #due(gap: number): boolean {
    return !this.#inflight && (this.#options.now?.() ?? Date.now()) - this.#lastAttempt >= gap;
  }

  refresh(): Promise<void> {
    if (this.#inflight) return this.#inflight;
    const host = this.#options.host();
    // Another account's figure is never shown for this one while its own is read.
    if (host !== this.#cacheHost) {
      this.#cacheHost = host;
      this.#set(null);
    }
    if (!host) return Promise.resolve();
    this.#lastAttempt = this.#options.now?.() ?? Date.now();
    const read = this.#options.fetchUser ?? ((target: string) => ghApiJson<unknown>(target, 'copilot_internal/user'));
    this.#inflight = (async () => {
      try {
        const parsed = parseQuota(await read(bareHost(host)), new Date(this.#lastAttempt));
        // An unreadable answer hides the meter instead of showing a stale figure as current; one for a host the
        // user has since left is dropped.
        if (this.#options.host() === host) this.#set(parsed);
      } catch {
        // offline, gh missing or signed out: keep what we have; the next read tries again
      } finally {
        this.#inflight = null;
      }
      if (this.#options.host() !== host) void this.refresh();
    })();
    return this.#inflight;
  }

  #set(next: CopilotQuota | null): void {
    const before = this.#quota;
    this.#quota = next;
    if (JSON.stringify(before && { ...before, fetchedAt: '' }) !== JSON.stringify(next && { ...next, fetchedAt: '' })) this.#options.onChange(next);
  }
}
