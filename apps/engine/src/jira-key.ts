const JIRA_KEY = /^[A-Za-z][A-Za-z0-9]+-\d+$/;

/**
 * The Jira issue key from what the user pasted: a bare key (`SPRINT-12`), a Jira issue link (`/browse/SPRINT-12`)
 * or a board link that selects the issue (`?selectedIssue=SPRINT-12` or `?issueKey=SPRINT-12`), upper-cased.
 */
export function jiraKeyFromInput(input: string): string | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  if (JIRA_KEY.test(raw)) return raw.toUpperCase();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const browse = /\/browse\/([A-Za-z][A-Za-z0-9]+-\d+)(?:\/|$)/i.exec(url.pathname);
  if (browse) return browse[1]!.toUpperCase();
  const selected = url.searchParams.get('selectedIssue') ?? url.searchParams.get('issueKey');
  return selected && JIRA_KEY.test(selected) ? selected.toUpperCase() : null;
}
