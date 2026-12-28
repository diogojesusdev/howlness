import type { JiraRefInfo, Review, ReviewCriteria } from '@howlness/protocol';

/** Reads one Jira issue; `refresh` skips what was remembered (the user pressed "Try again"). */
export type ReviewCriteriaSource = (key: string, options?: { refresh?: boolean }) => Promise<JiraRefInfo>;

const KEY = /(?<![A-Za-z0-9_])([A-Za-z][A-Za-z0-9]+-\d+)(?![A-Za-z0-9_])/g;
/** A pull request that names many issues is read against the first few: each one is a Jira call and a block of prompt. */
const MAX_KEYS = 3;
const TEXT_LIMIT = 6000;
const DESCRIPTION_LIMIT = 3000;

/** The Jira keys a review belongs under: its title, its head branch and the keys a Jira search recorded, upper-cased. */
export function reviewJiraKeys(review: Pick<Review, 'title' | 'headRef' | 'jiraKeys'>): string[] {
  const keys: string[] = [];
  const add = (raw: string) => {
    const key = raw.trim().toUpperCase();
    if (key && !keys.includes(key)) keys.push(key);
  };
  for (const source of [review.title, review.headRef]) for (const match of String(source ?? '').matchAll(KEY)) add(match[1]!);
  for (const raw of review.jiraKeys ?? []) add(String(raw));
  return keys;
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim() || 'Jira could not be read.';

/**
 * Reads the acceptance criteria of the given issues. It never makes any up: an issue that cannot be read, or that has
 * none, is listed as a problem with the reason in plain words, and the criteria are then `missing` until the user
 * decides to go on without them (`skipped`).
 */
export async function readCriteria(keys: string[], source: ReviewCriteriaSource, options: { refresh?: boolean } = {}): Promise<ReviewCriteria> {
  const issues: ReviewCriteria['issues'] = [];
  const problems: ReviewCriteria['problems'] = [];
  for (const key of keys.slice(0, MAX_KEYS)) {
    try {
      const info = await source(key, options);
      const text = info.acceptanceCriteria?.trim();
      if (!text) {
        problems.push({ key, reason: `${key} has no acceptance criteria in Jira (no field or "Acceptance criteria" section).` });
        continue;
      }
      issues.push({
        key,
        title: info.title,
        url: info.url,
        text: text.slice(0, TEXT_LIMIT),
        ...(info.description ? { description: info.description.slice(0, DESCRIPTION_LIMIT) } : {}),
      });
    } catch (error) {
      problems.push({ key, reason: reasonOf(error) });
    }
  }
  return { status: problems.length ? 'missing' : 'read', issues, problems };
}

/** The same criteria, once the user chose to go on without the ones that could not be read. */
export const skipMissing = (criteria: ReviewCriteria): ReviewCriteria => (criteria.status === 'missing' ? { ...criteria, status: 'skipped' } : criteria);

/** One plain sentence for what is missing, for a notice and for the verdict. */
export function criteriaNotice(criteria: ReviewCriteria): string {
  if (!criteria.problems.length) return '';
  return `The acceptance criteria could not be read: ${criteria.problems.map((problem) => problem.reason).join(' ')}`;
}

/** The criteria as the prompts of a review and of a group's comparison carry them. */
export function criteriaBlock(criteria: ReviewCriteria | undefined): string {
  if (!criteria) return '';
  const read = criteria.issues.map((issue) => [
    `Jira ${issue.key}: ${issue.title}`,
    issue.description ? `Description:\n${issue.description}` : '',
    `Acceptance criteria:\n${issue.text}`,
  ].filter(Boolean).join('\n')).join('\n\n');
  const missing = criteria.problems.length
    ? `${criteriaNotice(criteria)} Do not make up criteria: say in the review that they were not checked.`
    : '';
  return [read, missing].filter(Boolean).join('\n\n');
}
