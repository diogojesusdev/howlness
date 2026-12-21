import type { Review } from '@howlness/protocol';
import { jiraUrl } from './chips';

/** What grouping needs of a review: its title, head branch and any keys a Jira search recorded. */
export type ReviewJiraSource = Pick<Review, 'title' | 'headRef' | 'jiraKeys'>;

/** One Jira issue linked from a pull review's header. */
export interface ReviewJiraLink {
  key: string;
  url: string;
  /** The button's accessible name and tooltip. */
  label: string;
  title: string;
}

const KEY = /(?<![A-Za-z0-9_])([A-Za-z][A-Za-z0-9]+-\d+)(?![A-Za-z0-9_])/g;

/** Distinct Jira issue keys in a piece of text, in the order they appear and upper-cased as Jira writes them. */
export function jiraKeysFromText(text: string | null | undefined): string[] {
  const keys: string[] = [];
  for (const match of String(text ?? '').matchAll(KEY)) {
    const key = match[1]!.toUpperCase();
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** The Jira keys a pull request carries in its title or its head branch, without duplicates. */
export function reviewJiraKeys(review: Pick<Review, 'title' | 'headRef'> | null | undefined): string[] {
  if (!review) return [];
  const keys = new Set<string>();
  for (const source of [review.title, review.headRef]) for (const key of jiraKeysFromText(source)) keys.add(key);
  return [...keys];
}

/**
 * Every Jira key a review belongs under: the keys in its title and head branch, plus those recorded by a Jira search
 * (so a pull request that only mentions the key in its body or branch still joins the pasted key's group).
 */
export function reviewAllJiraKeys(review: ReviewJiraSource | null | undefined): string[] {
  if (!review) return [];
  const keys = new Set<string>();
  for (const key of reviewJiraKeys(review)) keys.add(key);
  for (const raw of review.jiraKeys ?? []) {
    const key = String(raw).trim().toUpperCase();
    if (key) keys.add(key);
  }
  return [...keys];
}

function groupByJiraKeys<T>(items: readonly T[], keysOf: (item: T) => string[]): { groups: Array<{ key: string; items: T[] }>; ungrouped: T[] } {
  const groups = new Map<string, T[]>();
  const ungrouped: T[] = [];
  for (const item of items) {
    const keys = keysOf(item);
    if (keys.length === 0) {
      ungrouped.push(item);
      continue;
    }
    for (const key of keys) {
      const list = groups.get(key) ?? [];
      list.push(item);
      groups.set(key, list);
    }
  }
  return { groups: [...groups].map(([key, list]) => ({ key, items: list })), ungrouped };
}

/**
 * Reviews grouped under every Jira key they carry, in the order the keys first appear; reviews with no key stay in
 * `ungrouped`, in their own order. A review that carries two keys sits under both.
 */
export function groupReviewsByJira<T extends ReviewJiraSource>(reviews: readonly T[]): { groups: Array<{ key: string; reviews: T[] }>; ungrouped: T[] } {
  const { groups, ungrouped } = groupByJiraKeys(reviews, (review) => reviewAllJiraKeys(review));
  return { groups: groups.map((group) => ({ key: group.key, reviews: group.items })), ungrouped };
}

/**
 * Review sessions of the rail grouped by the Jira keys of the review they run for (looked up by `reviewId`); sessions
 * of a review with no key stay in `ungrouped`.
 */
export function groupReviewSessionsByJira<T extends { reviewId?: string | null }>(
  sessions: readonly T[],
  reviews: readonly (ReviewJiraSource & { id: string })[],
): { groups: Array<{ key: string; sessions: T[] }>; ungrouped: T[] } {
  const byId = new Map(reviews.map((review) => [review.id, review]));
  const { groups, ungrouped } = groupByJiraKeys(sessions, (session) => reviewAllJiraKeys(session.reviewId ? byId.get(session.reviewId) : null));
  return { groups: groups.map((group) => ({ key: group.key, sessions: group.items })), ungrouped };
}

/**
 * Review sessions of the rail under the pull request they are about, in the order the sessions come; `other` holds the
 * ones whose pull request is not in PR Reviews any more.
 */
export function groupReviewSessionsByPull<T extends { reviewId?: string | null }, R extends { id: string }>(
  sessions: readonly T[],
  reviews: readonly R[],
): { pulls: Array<{ review: R; sessions: T[] }>; other: T[] } {
  const pulls = new Map<string, { review: R; sessions: T[] }>();
  const other: T[] = [];
  for (const session of sessions) {
    const review = reviews.find((item) => item.id === session.reviewId);
    if (!review) {
      other.push(session);
      continue;
    }
    const entry = pulls.get(review.id) ?? { review, sessions: [] };
    entry.sessions.push(session);
    pulls.set(review.id, entry);
  }
  return { pulls: [...pulls.values()], other };
}

/**
 * The Jira links a review header shows: one per distinct key in the pull request's title or head branch, and none when
 * no key is found or no Jira site is set in Settings.
 */
export function reviewJiraLinks(input: { review: Pick<Review, 'title' | 'headRef'> | null | undefined; jiraBase: string | null }): ReviewJiraLink[] {
  const base = input.jiraBase?.trim();
  if (!base) return [];
  const links: ReviewJiraLink[] = [];
  for (const key of reviewJiraKeys(input.review)) {
    const url = jiraUrl(key, { jiraBase: base });
    if (!url) continue;
    links.push({ key, url, label: `Open Jira issue ${key}`, title: `Open ${key} on Jira in your browser` });
  }
  return links;
}
