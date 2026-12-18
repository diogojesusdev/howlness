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
 * The header's two icon links, each present only when its target exists: the Jira issue of a change named after its
 * issue key (`SPRINT-123-…` → `SPRINT-123`), with a Jira site set in Settings; and the pull request of the change's
 * branch in the specs (store) repo, when there is one.
 */
export function changeLinks(input: { change: string; jiraBase: string | null; specsPr: PullRequest | null }): ChangeLink[] {
  const out: ChangeLink[] = [];
  const key = changeJiraKey(input.change);
  const jira = key ? jiraUrl(key, { jiraBase: input.jiraBase }) : null;
  if (key && jira) {
    out.push({ icon: 'jira', url: jira, label: `Open Jira issue ${key}`, title: `Open ${key} on Jira in your browser` });
  }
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
