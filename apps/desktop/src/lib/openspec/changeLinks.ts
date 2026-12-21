import type { IconName } from '../icons';
import type { PullRequest } from '@howlness/protocol';
import { changeJiraKey, jiraUrl } from '../chips';

/** One icon link of the OpenSpec Overview header: the change's Jira issue, or the specs repo's pull request. */
export interface ChangeLink {
  icon: IconName;
  url: string;
  /** The tooltip and accessible name: say what happens, naming the issue or the pull request. */
  label: string;
  /** The longer line the tooltip shows when it has one. */
  title: string;
}

/**
 * The Jira issue link of a change named after its issue key (`SPRINT-123-…` → `SPRINT-123`), with a Jira site set in
 * Settings; null when the name carries no key or no site is set. One rule for the OpenSpec Overview header and the
 * workspace top bar, so both show (and open) the same issue for the same change.
 */
export function changeJiraLink(change: string | null | undefined, jiraBase: string | null): ChangeLink | null {
  const key = changeJiraKey(change);
  const jira = key ? jiraUrl(key, { jiraBase }) : null;
  return key && jira ? { icon: 'jira', url: jira, label: `Open Jira issue ${key}`, title: `Open ${key} on Jira in your browser` } : null;
}

/**
 * The header's two icon links, each present only when its target exists: the Jira issue of a change named after its
 * issue key (`SPRINT-123-…` → `SPRINT-123`), with a Jira site set in Settings; and the pull request of the change's
 * branch in the specs (store) repo, when there is one.
 */
export function changeLinks(input: { change: string; jiraBase: string | null; specsPr: PullRequest | null }): ChangeLink[] {
  const out: ChangeLink[] = [];
  const jira = changeJiraLink(input.change, input.jiraBase);
  if (jira) out.push(jira);
  const pr = input.specsPr;
  if (pr) {
    out.push({
      icon: 'github',
      url: pr.url,
      label: `Open specs pull request #${pr.number}`,
      title: `#${pr.number} ${pr.title}${pr.draft ? ' (draft)' : ''}: the specs repo's pull request, opened on GitHub`,
    });
  }
  return out;
}
