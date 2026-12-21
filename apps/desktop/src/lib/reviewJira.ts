import type { Review } from '@howlness/protocol';
import { jiraUrl } from './chips';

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
