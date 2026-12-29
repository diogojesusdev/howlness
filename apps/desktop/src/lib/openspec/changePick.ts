import type { ChangeSummary } from '@howlness/protocol';

/**
 * The change a workspace shows (ADR-0082): the active change of the branch it is on. A branch holds one active change,
 * and picking a branch is how a user picks a change, so nothing else chooses between changes. In order:
 *  1. the picked change, while it is one of the open changes (the rail, the All changes list and a session's own change
 *     pick this way; a change in its own checkout is a pick of its branch without a checkout);
 *  2. the one open change that is on the folder's branch (`change.branch`, else the folder's own branch);
 *  3. nothing: no open change on the branch ("none"), or more than one ("several": the user picks, nobody guesses).
 * An archived change is never the active one, and neither is a pick that is not open: it is forgotten, not followed.
 * A folder that is not in git has no branch to read a change from, so it shows the picked open change, else the newest.
 */
export type ChangeViewKind = 'loading' | 'change' | 'none' | 'several';

export interface ChangeViewState {
  /** The change to show; null unless `kind` is `change`. */
  id: string | null;
  kind: ChangeViewKind;
  /** The open changes of the branch when `kind` is `several`. */
  ids: string[];
  /** The branch the shown change (or, without one, the folder) is on; null without git. */
  branch: string | null;
}

/** The branch a change's files are on: its own checkout's, else the folder's. */
export const changeBranch = (change: Pick<ChangeSummary, 'branch'>, folderBranch: string | null | undefined): string | null => change.branch ?? folderBranch ?? null;

/** What a view of the active change draws; `active` null means the overview is not read yet. */
export function changeView(pick: string | null, active: ChangeSummary[] | null, folderBranch: string | null | undefined): ChangeViewState {
  const branch = folderBranch ?? null;
  if (!active) return { id: null, kind: 'loading', ids: [], branch };
  const picked = pick ? active.find((change) => change.id === pick) : undefined;
  if (picked) return { id: picked.id, kind: 'change', ids: [picked.id], branch: changeBranch(picked, branch) };
  const own = branch ? active.filter((change) => changeBranch(change, branch) === branch) : active.slice(0, 1);
  if (own.length === 1) return { id: own[0]!.id, kind: 'change', ids: [own[0]!.id], branch };
  if (own.length === 0) return { id: null, kind: 'none', ids: [], branch };
  return { id: null, kind: 'several', ids: own.map((change) => change.id), branch };
}

/** The open changes of every branch the overview knows, by branch: what the branch picker marks. */
export function changesByBranch(active: ChangeSummary[] | null, folderBranch: string | null | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const change of active ?? []) {
    const branch = changeBranch(change, folderBranch);
    if (branch) (out[branch] ??= []).push(change.name);
  }
  return out;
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
