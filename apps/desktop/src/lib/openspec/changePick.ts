import type { ChangeSummary } from '@howlness/protocol';

/**
 * The change a folder shows in the OpenSpec panel and the Source control tab: the picked one while it still exists
 * (open or archived), else the newest open change, else the newest archived change when no open change is left. The
 * rail's change groups pick it (a header click), and so does opening a session of another change. A pick made before
 * its change was archived names the un-dated change (`name`); with no open change left it follows the archived folder
 * it became, so archiving the last change keeps the overview and its Source control repo columns on screen.
 * A pick that is in neither list is kept, never replaced by another change: its change may live on a branch that is
 * not checked out yet, and showing another one would forget what the user chose (`changeView` says it is waiting).
 * Only a folder that never had a pick shows the newest open change.
 */
export function pickedChange(pick: string | null, active: ChangeSummary[], archived: ChangeSummary[]): string | null {
  if (pick) {
    if (active.some((change) => change.id === pick) || archived.some((change) => change.id === pick)) return pick;
    const followed = archived.find((change) => change.name === pick);
    if (followed) return active[0]?.id ?? followed.id;
    return pick;
  }
  return active[0]?.id ?? archived[0]?.id ?? null;
}

/**
 * What a view of the picked change draws: the change to show, or the name of a saved pick whose change is not in
 * the lists (`waiting`), so the view says it is waiting for it instead of drawing another change. Null lists mean the
 * overview is not read yet: nothing is shown and nothing is waiting.
 */
export function changeView(pick: string | null, active: ChangeSummary[] | null, archived: ChangeSummary[]): { id: string | null; waiting: string | null } {
  if (!active) return { id: null, waiting: null };
  const id = pickedChange(pick, active, archived);
  const known = !!id && (active.some((change) => change.id === id) || archived.some((change) => change.id === id));
  return id && !known ? { id: null, waiting: id } : { id, waiting: null };
}

/** The text "+ New change…" puts in the Workspace Master's composer. */
export const NEW_CHANGE_PROMPT = 'Create a new OpenSpec change: ';

/** The Workspace Master prompt for a change started from a Jira PBI: the issue link comes first, the user can add context. */
export function newChangePrompt(jiraUrl?: string | null): string {
  return jiraUrl ? `Create a new OpenSpec change from this Jira PBI: ${jiraUrl}` : NEW_CHANGE_PROMPT;
}

const JIRA_KEY = /^[A-Za-z][A-Za-z0-9]+-\d+$/;

/** The key from a Jira ID or the links Jira copies: `/browse/KEY`, or a board's `?selectedIssue=KEY`. */
export function jiraKeyFromInput(input: string): string | null {
  const raw = input.trim();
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
