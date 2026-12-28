import type { IconName } from '../icons';
import { changeJiraKey, jiraUrl } from '../chips';

/** One icon link of the OpenSpec Overview header: the change's Jira issue. */
export interface ChangeLink {
  icon: IconName;
  url: string;
  /** The tooltip and accessible name: say what happens, naming the issue or the pull request. */
  label: string;
  /** The longer line the tooltip shows when it has one. */
  title: string;
}

/**
 * The Jira issue link of a change named after its issue key (`PROJ-123-…` → `PROJ-123`), with a Jira site set in
 * Settings; null when the name carries no key or no site is set. One rule for the OpenSpec Overview header and the
 * workspace top bar, so both show (and open) the same issue for the same change.
 */
export function changeJiraLink(change: string | null | undefined, jiraBase: string | null): ChangeLink | null {
  const key = changeJiraKey(change);
  const jira = key ? jiraUrl(key, { jiraBase }) : null;
  return key && jira ? { icon: 'jira', url: jira, label: `Open Jira issue ${key}`, title: `Open ${key} on Jira in your browser` } : null;
}

/**
 * The header's icon links, each present only when its target exists: the Jira issue of a change named after its issue
 * key (`PROJ-123-…` → `PROJ-123`), with a Jira site set in Settings. The specs repo's pull request is not a header
 * icon: it is the PR step of the graph's specs lane, with its state.
 */
export function changeLinks(input: { change: string; jiraBase: string | null }): ChangeLink[] {
  const jira = changeJiraLink(input.change, input.jiraBase);
  return jira ? [jira] : [];
}
