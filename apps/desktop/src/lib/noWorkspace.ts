import type { SessionSummary } from '@howlness/protocol';
import { orderedSessions } from './railOrder';
import type { Tab } from './store.svelte';

/**
 * The scope-page views "No workspace" offers. It is the app's private folder, not a repo or folder: it has no source
 * control, files to browse, terminal or Runbook, and no workspace settings, so those views are not offered. Sessions are
 * the page; My notes and Memory are keyed by the scope id and work as they do anywhere (Memory is what its sessions
 * are shown when they open, so the user must be able to read and prune it).
 */
const NO_WORKSPACE_VIEWS: ReadonlySet<Tab> = new Set<Tab>(['sessions', 'notes', 'memory', 'cost']);

/** Whether a scope view exists for the scope: every view does for a real workspace, a few for "No workspace". */
export const scopeViewAllowed = (view: Tab, internal: boolean): boolean => !internal || NO_WORKSPACE_VIEWS.has(view);

/** The view to show: the wanted one, or Sessions when "No workspace" has no such view (a saved view, a link, a shortcut). */
export const scopeViewFor = (view: Tab, internal: boolean): Tab => (scopeViewAllowed(view, internal) ? view : 'sessions');

/**
 * The sessions of the app's own folder — the ones that belong to no repo or folder — split the way the rail's
 * "No workspace" section shows them. It is not a workspace, so it has no lead card and no change groups, and the
 * engine refuses to make a Workspace Master for it, so one an older install left there is not listed.
 */
export interface NoWorkspaceSessions {
  /** The open sessions, in the rail's own order. */
  live: SessionSummary[];
  /** The PR review sessions, newest updated first. */
  reviews: SessionSummary[];
  /** The archived ones, newest archived first. */
  archived: SessionSummary[];
}

const EMPTY: NoWorkspaceSessions = { live: [], reviews: [], archived: [] };

/**
 * Whether the rail shows its "No workspace" section: while it holds a session, or while the user is working in the
 * app's own folder.
 */
export const showsNoWorkspaceSection = (hasScope: boolean, sessionCount: number, selected: boolean): boolean =>
  hasScope && (sessionCount > 0 || selected);

/**
 * Whether the rail shows the quiet "New session" row at the bottom of the workspaces: it stands in for the "No
 * workspace" section until that section exists, so the way to start a session with no workspace is always there. It
 * does not need the app's folder to exist yet (the first session creates it). A typed search narrows the rail to what
 * matches, so it hides then (the header keeps the same button), and so while the state is being read again.
 */
export const showsNewNoWorkspaceEntry = (sectionShown: boolean, searching: boolean, reconnecting = false): boolean =>
  !sectionShown && !searching && !reconnecting;

/**
 * `search` narrows all three lists by title, as the rail's search does for a repo or folder; an empty one
 * leaves them whole. `order` is the rail order the user dragged the section's rows into, if any.
 */
export function noWorkspaceSessions(
  sessions: readonly SessionSummary[],
  scopeId: string | null,
  order?: readonly string[],
  search = '',
): NoWorkspaceSessions {
  if (!scopeId) return EMPTY;
  const live: SessionSummary[] = [];
  const reviews: SessionSummary[] = [];
  const archived: SessionSummary[] = [];
  for (const session of sessions) {
    if (session.scopeId !== scopeId || session.kind === 'workspace-master') continue;
    if (session.archivedAt) archived.push(session);
    else if (session.kind === 'review') reviews.push(session);
    else live.push(session);
  }
  reviews.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  archived.sort((a, b) => Date.parse(b.archivedAt ?? '') - Date.parse(a.archivedAt ?? ''));
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list: SessionSummary[]) => (words.length === 0
    ? list
    : list.filter((session) => words.every((word) => (session.title ?? '').toLowerCase().includes(word))));
  return { live: shown(orderedSessions(live, order)), reviews: shown(reviews), archived: shown(archived) };
}
