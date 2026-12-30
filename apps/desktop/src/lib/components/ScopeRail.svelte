<script lang="ts">
import { isMac } from '../platform';
import SearchField from '../ui/SearchField.svelte';
import { confirmAction } from '../ui/confirm.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Input from '../ui/Input.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import Menu from '../ui/Menu.svelte';
import MenuButton from '../ui/MenuButton.svelte';
import Button from '../ui/Button.svelte';
import Dialog from '../ui/Dialog.svelte';
import Field from '../ui/Field.svelte';
import Select from '../ui/Select.svelte';
import type { Scope, SessionSummary } from '@howlness/protocol';
import { desktop } from '../boot';
import { headlessError, sharedConnection } from '../sharedConnection.svelte';
import { sharedView } from '../sharedView.svelte';
import { railSharedSessions, sharedProviderLabel, sharedWorking, type SharedSessionInfo } from '../sharedSessions';
import { duplicateSharedToLocal, moveSessionToShared } from '../sessionTransfer';
import { canMoveToShared } from '../sessionTransferRules';
import { fmtClock, fmtTime, fmtUsd, fmtUsdCents, totalUsd } from '../format';
import { awaitsApproval, leadClearNote, leadRole, nestLaunched, stateMark, waitingText, workingCount } from '../orchestration';
import { isPickClick, pickAll, pickRow as pickRowState } from '../railSelection';
import { railGroups, type RailGroup, type RailRowInfo } from '../railGroups';
import { countSummarySession, emptySummaryCounts, railSummaryState, summaryMark, type SummaryCounts } from '../railSummary';
import { moveBlock, orderedSessions, pruneSessionOrder, railBlocks, readSessionOrder, writeSessionOrder, type RailBlock, type SessionOrder } from '../railOrder';
import { scopeDrop, type ScopeDrop } from '../railScopeDrop';
import { noWorkspaceSessions, showsNewNoWorkspaceEntry, showsNoWorkspaceSection } from '../noWorkspace';
import { countUnread, isUnread } from '../sessionsSeen';
import { isHookSession } from '../railSessions';
import { sessionAge } from '../sessionAge.svelte';
import { isOpenSpecStage, stageChipClass, stageClass, stageIconName } from '../openspec/stageStyle';
import { ribbonLabel } from '../openspec/stageRibbon';
import { railRepos } from '../openspec/railRepos.svelte';
import { shortSessionTitle, rowSubject, shortSubject } from '../openspec/repoGroups';
import { jiraUrl } from '../chips';
import { readSize, writeSize } from '../layout';
import { groupReviewSessionsByJira, groupReviewSessionsByPull } from '../reviewJira';
import { plainTitle, reviewStatus } from '../review/model';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import ContactMark from './ContactMark.svelte';
import SubagentMark from './SubagentMark.svelte';
import QueuedMark from './QueuedMark.svelte';
import CollapseToggle from '../ui/CollapseToggle.svelte';
import IconButton from '../ui/IconButton.svelte';
import LeadCard from './LeadCard.svelte';
import Spinner from './Spinner.svelte';
import StateMark from './StateMark.svelte';
import SelectionTick from './SelectionTick.svelte';
import OpenSpecTag from './OpenSpecTag.svelte';
import CopilotAppImport from './CopilotAppImport.svelte';
import RepoPicker from './RepoPicker.svelte';
import MultiRepoDialog from './MultiRepoDialog.svelte';
import MultiRepoInstructions from './MultiRepoInstructions.svelte';
import ClearSessionDialog from './ClearSessionDialog.svelte';
import { setClearedAt } from '../clearedView.svelte';
import { untrack } from 'svelte';
import { OTHER_GROUP } from '../openspec/rail.svelte';
import { changeJiraLink } from '../openspec/changeLinks';
import type { ChangeLink } from '../openspec/changeLinks';
import { progressView } from '../openspec/progress.svelte';
import { newChange } from '../openspec/newChange.svelte';
import { draftPlace } from '../railDraft';

/** The hover text of a session in the rail includes its Copilot spend. */
const hoverTitle = (session: SessionSummary, ...lines: string[]) => [...lines, (session.credits ?? 0) > 0 ? `${fmtUsd(totalUsd(session.costUsd, session.credits))} spent` : ''].filter(Boolean).join('\n');

let { onCollapse }: { onCollapse?: () => void } = $props();

let adding = $state(false);
/** The multi-repo workspace dialog: a new one (`group: null`) or the repos of an existing one. */
let multiRepoDialog = $state<{ group: Scope | null } | null>(null);
/** The multi-repo workspace whose shared instructions file is open. */
let instructionsFor = $state<Scope | null>(null);
/** The Workspaces header's + menu (a session, a workspace, an import from Copilot) and the import dialog it opens. */
let importer = $state<ReturnType<typeof CopilotAppImport> | null>(null);
/** "+ New": a session that belongs to no repo or folder, so it can take a moment to open. */
let newBusy = $state(false);
let query = $state('');
/** The one menu that is open: a scope's actions (···), a scope's + (New session or New OpenSpec change), a session, or an archived session. */
let menu = $state<{ kind: 'scope' | 'new' | 'session' | 'archived' | 'shared'; id: string } | null>(null);
let renaming = $state<string | null>(null);
let renameText = $state('');
let dragId = $state<string | null>(null);
/** What a dropped scope would do (see `railScopeDrop`); null where it may not be dropped. */
let dropPlan = $state<ScopeDrop | null>(null);
/** Where the drop line is drawn: above or below a row. */
const dropAt = $derived(dropPlan?.line ?? null);
/** The order the user dragged each repo or folder's sessions into (see `railOrder`). */
let sessionOrder = $state<SessionOrder>(readSessionOrder());
/** The session row being dragged, and where it would land: above or below a block (a row and what it launched). */
let dragSession = $state<{ id: string; scopeId: string } | null>(null);
let sessionDrop = $state<{ scopeId: string; rootId: string; side: 'before' | 'after' } | null>(null);
/** A scope being opened or removed, or a session being archived: the answer can be a clone on disk. */
let busyId = $state<string | null>(null);
/** The lead whose Clear… dialog is open: only Workspace Masters and Change Masters have Clear in the rail menu. */
let clearTarget = $state<SessionSummary | null>(null);
const clearRole = $derived(clearTarget ? leadRole(clearTarget) : null);
const clearLaunched = $derived(clearTarget ? store.sessionIndex.launched(clearTarget) : []);
const clearSubagents = $derived(clearTarget ? store.sessionIndex.children(clearTarget.id) : []);
const clearNote = $derived(clearTarget && clearRole ? leadClearNote(clearTarget, clearRole) : '');
/** The session whose conversation is loading. */
let openingId = $state<string | null>(null);
/**
 * Which repos and folders show their sessions. Clicking a row or its caret flips it.
 * Other navigation opens the selected workspace. Remembered on this machine across reloads.
 */
const EXPANDED_KEY = 'howlness.rail.expanded';
let expanded = $state<Record<string, boolean>>(readExpanded());
let openingWorkspace: { id: string } | null = null;

function readExpanded(): Record<string, boolean> {
  try {
    const stored = JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? '{}') as unknown;
    return stored && typeof stored === 'object' ? (stored as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function setExpanded(next: Record<string, boolean>) {
  // Forget repos and folders that were removed.
  const known = store.app ? new Set(store.app.scopes.map((scope) => scope.id)) : null;
  expanded = known ? Object.fromEntries(Object.entries(next).filter(([id]) => known.has(id))) : next;
  try {
    localStorage.setItem(EXPANDED_KEY, JSON.stringify(expanded));
  } catch {
    // Storage blocked: the rail still remembers until the window closes.
  }
}

/**
 * Whether the "No workspace" section shows its sessions. Its own state, remembered on this machine like the repos
 * and folders' rows: it is a section of the rail, not a workspace, so it has no row of its own.
 */
const NO_WORKSPACE_KEY = 'howlness.rail.noWorkspace';
let noWorkspaceOpen = $state(readNoWorkspaceOpen());

function readNoWorkspaceOpen(): boolean {
  try {
    const stored = localStorage.getItem(NO_WORKSPACE_KEY);
    return stored === null ? true : stored === '1';
  } catch {
    return true;
  }
}

function toggleNoWorkspace() {
  // Folding the section takes its rows (and the only way out of a selection) with it.
  if (noWorkspaceOpen && selectingFor === internalScope?.id) stopSelecting();
  noWorkspaceOpen = !noWorkspaceOpen;
  try {
    localStorage.setItem(NO_WORKSPACE_KEY, noWorkspaceOpen ? '1' : '0');
  } catch {
    // Storage blocked: the section still keeps its state until the window closes.
  }
}

/**
 * The shared server's own section of the rail: a connected server's sessions, set apart from the repos, folders and
 * No workspace. It folds like No workspace and remembers it on this machine; a shared session opens in the Workspace's
 * main pane.
 */
const SHARED_OPEN_KEY = 'howlness.rail.shared';
let sharedOpen = $state(readSharedOpen());
let sharedTried = false;
let sharedCreateOpen = $state(false);
let sharedCreating = $state(false);
let sharedTitle = $state('');
let sharedBackend = $state<'openrouter' | 'deepseek'>('openrouter');
let sharedError = $state('');
let movingSharedId = $state<string | null>(null);
let duplicatingId = $state<string | null>(null);
const sharedBackends = [{ value: 'openrouter', label: 'OpenRouter' }, { value: 'deepseek', label: 'DeepSeek' }];
const sharedBridge = desktop()?.headless;
const sharedVisible = $derived(!!sharedConnection.url || sharedConnection.ready);
// A moved session keeps a row in its workspace pointing at the server: it is not listed a second time under Shared server.
const sharedPointerIds = $derived(new Set((store.app?.sessions ?? []).map((item) => item.sharedId).filter((id): id is string => !!id)));
const sharedRoster = $derived(railSharedSessions(sharedConnection.sessions).filter((session) => !sharedPointerIds.has(session.id)));

function readSharedOpen(): boolean {
  try {
    const stored = localStorage.getItem(SHARED_OPEN_KEY);
    return stored === null ? true : stored === '1';
  } catch {
    return true;
  }
}

function toggleShared() {
  sharedOpen = !sharedOpen;
  try {
    localStorage.setItem(SHARED_OPEN_KEY, sharedOpen ? '1' : '0');
  } catch {
    // Storage blocked: the section still keeps its state until the window closes.
  }
}

// Connect with the address saved on this machine once the rail mounts; Settings can connect to another server later.
$effect(() => {
  if (!sharedConnection.url || sharedTried || sharedConnection.ready) return;
  sharedTried = true;
  untrack(() => void sharedConnection.refresh());
});

// Other devices create and move shared sessions along: the list polls modestly while the window is visible, and
// catches up at once when it comes back to the front. The shared server has no event socket for desktop clients.
$effect(() => {
  if (!sharedConnection.url) return;
  const refresh = () => {
    if (!document.hidden) void sharedConnection.refresh();
  };
  // An unreachable server is retried less often, so the section does not flip between connecting and its error.
  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
    if (untrack(() => sharedConnection.ready) || ticks % 6 === 0) refresh();
  }, 5000);
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  return () => {
    clearInterval(timer);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
});

function openShared(id: string) {
  if (sharedConnection.running) return;
  if (selectingFor) stopSelecting();
  sharedView.open(id);
}

function openSharedCreate() {
  if (!sharedBridge || !sharedConnection.ready || sharedConnection.running) return;
  sharedError = '';
  sharedCreateOpen = true;
}

async function createSharedSession() {
  if (!sharedBridge || sharedCreating || sharedConnection.running) return;
  sharedCreating = true;
  sharedError = '';
  try {
    const session = await sharedBridge.create(sharedBackend, sharedTitle);
    sharedConnection.sessions = [session, ...sharedConnection.sessions];
    sharedCreateOpen = false;
    sharedTitle = '';
    if (selectingFor) stopSelecting();
    sharedView.open(session.id);
  } catch (reason) {
    sharedError = headlessError(reason);
  } finally {
    sharedCreating = false;
  }
}

/** Moves a local session's history to the shared server; its row stays here and opens the shared session. */
async function moveToShared(session: SessionSummary) {
  if (movingSharedId || !sharedConnection.ready) return;
  menu = null;
  const where = sharedConnection.url || 'the shared server';
  const moved = await confirmAction({
    title: `Move “${shownTitle(session.scopeId, session)}” to the shared server?`,
    body: `Its history moves to ${where} and this row opens it there. The conversation is removed from this computer.`,
    action: 'Move session',
    tone: 'danger',
  });
  if (!moved) return;
  movingSharedId = session.id;
  try {
    const remote = await moveSessionToShared(session.id);
    await store.refreshState().catch(() => undefined);
    if (selectingFor) stopSelecting();
    sharedView.open(remote.id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    movingSharedId = null;
  }
}

/** Copies a shared session under No workspace on this computer; the shared session stays as it is. */
async function duplicateShared(session: SharedSessionInfo) {
  if (duplicatingId) return;
  menu = null;
  duplicatingId = session.id;
  try {
    const copy = await duplicateSharedToLocal(session.id);
    await store.refreshState().catch(() => undefined);
    if (selectingFor) stopSelecting();
    sharedView.clear();
    await store.openSession(copy.scopeId, copy.id);
    store.toast('info', 'Duplicated under No workspace');
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    duplicatingId = null;
  }
}

// Navigation from elsewhere reveals the selected workspace; a rail click already set its expansion.
$effect(() => {
  const id = store.scopeId;
  void store.railReveal;
  if (!id) return;
  untrack(() => {
    if (internalScope?.id === id) {
      if (!noWorkspaceOpen) toggleNoWorkspace();
      return;
    }
    const selection = store.scopeRailSelection;
    if (selection === 'keep' || (selection === 'restore' && expanded[id] !== undefined)) return;
    if (expanded[id] !== true) setExpanded({ ...expanded, [id]: true });
  });
});

/** Scopes whose archived sessions are showing. */
let archivedOpen = $state<Record<string, boolean>>({});
let reviewsOpen = $state<Record<string, boolean>>({});
/** Open until the user folds it: a review and what was discussed about it are found without looking for them. */
const reviewsShown = (key: string): boolean => reviewsOpen[key] ?? readSize(`railReviewsFolded.${key}`, 0, 0, 1) === 0;
/** The scope whose sessions are in multi-select mode, and the ones ticked. */
let selectingFor = $state<string | null>(null);
let selected = $state<string[]>([]);
/** The row a Shift+click measures its range from: the last one clicked. */
let anchor = $state<string | null>(null);
/** The scope a bulk delete is running on. */
let bulkBusy = $state<string | null>(null);
/** Session groups a feature supplies (OpenSpec: by change) that the user folded, by `scopeId\ngroupKey`. */
let groupClosed = $state<Record<string, boolean>>({});
// A session started from a change shows its new row in that change's group, so a folded group opens for it.
$effect(() => {
  const scopeId = store.draft?.scopeId;
  const change = store.draftChange?.change ?? store.stageDraft?.change;
  if (!scopeId || !change) return;
  untrack(() => {
    const key = `${scopeId}\n${change}`;
    if (groupClosed[key]) groupClosed = { ...groupClosed, [key]: false };
  });
});
/** The card whose name is being edited, and the text so far. */
let renamingSession = $state<string | null>(null);
let renameSessionText = $state('');

/**
 * The sessions the rail draws, counts and searches: the hidden sessions of agentic hooks are left out of every view.
 * A draft that has become a real session is drawn once, in the draft's place, until the selection takes over.
 */
/** Sub-agents working or waiting for the user, by the session that spawned them: the mark on that session's row. */
const subagentActivity = $derived(store.sessionIndex.subagentActivity);
const railList = $derived(store.sessionIndex.rail.filter((session) => session.id !== store.draftSession?.id));

/**
 * The sessions under each scope, in the order the user put them in. A session the order does not know
 * yet (a new one, a restored one) goes above them, newest created first; `temporary` runs last. A
 * session that updates never moves: the list is the user's, not the newest first. The leads (the
 * workspace's Workspace Master, a change's Change Master) are cards of their own, never rows here.
 */
const sessionsByScope = $derived.by(() => {
  const map = new Map<string, SessionSummary[]>();
  for (const session of railList) {
    if (session.archivedAt || session.kind === 'review' || leadRole(session)) continue;
    // A task its Change Master launched in a sibling repo of the same multi-repo workspace belongs to the master's scope.
    const home = store.sessionIndex.changeHome(session) ?? session.scopeId;
    const list = map.get(home) ?? [];
    list.push(session);
    map.set(home, list);
  }
  return new Map([...map].map(([scopeId, list]) => [scopeId, orderedSessions(list, sessionOrder[scopeId])]));
});

/**
 * A repo or folder that was removed takes its order with it, so the key does not grow. Its sessions and the
 * deleted ones are dropped by `orderedSessions` when they are missing; the next drop leaves them out for good.
 */
$effect(() => {
  const scopeIds = store.app?.scopes.map((scope) => scope.id) ?? null;
  if (!scopeIds) return;
  untrack(() => {
    const next = pruneSessionOrder(sessionOrder, scopeIds, railList.map((session) => session.id));
    if (next === sessionOrder) return;
    sessionOrder = next;
    writeSessionOrder(next);
  });
});

const reviewsByScope = $derived.by(() => {
  const map = new Map<string, SessionSummary[]>();
  for (const session of railList) {
    if (session.kind !== 'review' || session.archivedAt) continue;
    const list = map.get(session.scopeId) ?? [];
    list.push(session);
    map.set(session.scopeId, list);
  }
  for (const list of map.values()) list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return map;
});

const jiraBase = $derived(store.app?.settings.jiraBaseUrl ?? null);

function openJira(key: string): void {
  const url = jiraUrl(key, { jiraBase });
  if (url) void openExternal(url);
}

/** Reviews are read once when the rail lists review sessions, so PR reviews can be headed by their Jira keys. */
let reviewsAsked = false;
$effect(() => {
  if (reviewsAsked || store.reviews.length > 0) return;
  if (!railList.some((session) => session.kind === 'review' && !session.archivedAt)) return;
  reviewsAsked = true;
  untrack(() => void store.loadReviews().catch(() => {}));
});

/**
 * The app's own folder: where the sessions that belong to no repo or folder run. It is a real scope (artifacts,
 * My Notes, memory and terminals are keyed by a scope id) but never a workspace, so it gets no row and no
 * Workspace Master — the rail shows its sessions in a section of their own.
 */
const internalScope = $derived((store.app?.scopes ?? []).find((scope) => scope.internal === true) ?? null);

/** The repos and folders the rail lists, in the user's order: the app's own folder is not one of them. */
/** The stage runs a newer run of the same stage (of the same change) replaced: the rail strikes them through. */
const superseded = $derived(store.sessionIndex.superseded);
const workspaceCount = $derived((store.app?.scopes ?? []).filter((scope) => !scope.internal && !scope.background).length);

/**
 * A multi-repo workspace's repos are listed right under it, indented, and fold with it. The rail keeps them as rows of
 * their own: each one is still a normal repo with its own sessions.
 */
const scopes = $derived.by(() => {
  const all = (store.app?.scopes ?? []).filter((scope) => !scope.internal && !scope.background);
  const byId = new Map(all.map((scope) => [scope.id, scope]));
  const nested = (scope: Scope) => !!scope.group && byId.has(scope.group);
  const list: Scope[] = [];
  for (const scope of all) {
    if (nested(scope)) continue;
    list.push(scope);
    for (const id of scope.members ?? []) {
      const member = byId.get(id);
      if (member && member.group === scope.id) list.push(member);
    }
  }
  if (!query.trim()) return list.filter((scope) => !nested(scope) || isOpen(byId.get(scope.group!)!));
  return list.filter((scope) => matches(`${scope.label} ${scope.host ?? ''} ${scope.repo ?? ''} ${scope.path}`)
    || (sessionsByScope.get(scope.id) ?? []).some((session) => matches(session.title))
    || (reviewsByScope.get(scope.id) ?? []).some((session) => matches(session.title))
    || (archivedByScope.get(scope.id) ?? []).some((session) => matches(session.title)));
});

function matches(text: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = text.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** The sessions that belong to no repo or folder, split the way the "No workspace" section shows them. */
const noWorkspace = $derived(noWorkspaceSessions(
  railList,
  internalScope?.id ?? null,
  internalScope ? sessionOrder[internalScope.id] : undefined,
  query,
));
const noWorkspaceCount = $derived(noWorkspace.live.length + noWorkspace.reviews.length + noWorkspace.archived.length);
/** Shown while it holds a session (a search narrows that), and while the user is working in it. */
const showNoWorkspace = $derived(showsNoWorkspaceSection(!!internalScope, noWorkspaceCount, store.scopeId === internalScope?.id));
/** While the section does not exist yet, the list's bottom row is the way in to a session with no workspace. */
const showNewNoWorkspace = $derived(showsNewNoWorkspaceEntry(showNoWorkspace, !!query.trim(), store.stateRetrying));

const archivedByScope = $derived.by(() => {
  const map = new Map<string, SessionSummary[]>();
  for (const session of railList) {
    if (!session.archivedAt || leadRole(session)) continue;
    const list = map.get(session.scopeId) ?? [];
    list.push(session);
    map.set(session.scopeId, list);
  }
  for (const list of map.values()) list.sort((a, b) => Date.parse(b.archivedAt ?? '') - Date.parse(a.archivedAt ?? ''));
  return map;
});

/**
 * What each repo or folder's row shows — sessions waiting, sessions working, sub-agents, lifetime spend — counted once
 * per change of the session list instead of once per row: the rail re-renders on every session update, and each row used
 * to walk every session for this.
 */
const scopeTotals = $derived.by(() => {
  const totals = new Map<string, SummaryCounts & { agents: number; spend: number }>();
  for (const session of store.app?.sessions ?? []) {
    const entry = totals.get(session.scopeId) ?? { ...emptySummaryCounts(), agents: 0, spend: 0 };
    // The spend of a workspace covers every session it ever ran, archived and review sessions included.
    entry.spend += totalUsd(session.costUsd, session.credits);
    if (!session.archivedAt && !isHookSession(session)) {
      // Waiting, approval, failed and running sessions: the row's summary mark comes from these counts.
      countSummarySession(entry, session);
      entry.agents += session.subagentsRunning ?? 0;
    }
    totals.set(session.scopeId, entry);
  }
  return totals;
});
const NO_TOTALS: SummaryCounts & { agents: number; spend: number } = { ...emptySummaryCounts(), agents: 0, spend: 0 };

/** A folded multi-repo workspace hides its repos' rows, so its row carries their news (and spend) as well. */
function rowTotals(scope: Scope): SummaryCounts & { agents: number; spend: number } {
  const own = scopeTotals.get(scope.id) ?? NO_TOTALS;
  if (!scope.members?.length || isOpen(scope)) return own;
  const sum = { ...own };
  for (const id of scope.members) {
    const member = scopeTotals.get(id);
    if (!member) continue;
    sum.needs += member.needs; sum.approvals += member.approvals; sum.failed += member.failed; sum.running += member.running;
    sum.agents += member.agents; sum.spend += member.spend;
  }
  return sum;
}

/** A search shows every match with its sessions: that is what the user is looking for. */
function isOpen(scope: Scope): boolean {
  if (query.trim()) return true;
  // A multi-repo workspace starts open, so its repos are in sight.
  return expanded[scope.id] ?? !!scope.members;
}

function toggleOpen(scope: Scope) {
  const next = !isOpen(scope);
  setExpanded({ ...expanded, [scope.id]: next });
  if (!next && selectingFor === scope.id) stopSelecting();
}

/**
 * Multi-select stays inside one repo/folder: the bar under its list can only delete its own sessions. The PR reviews
 * group opens with it, because the bar acts on those rows too and a ticked row the user cannot see is a lie.
 */
function startSelecting(scopeId: string) {
  menu = null;
  selectingFor = scopeId;
  selected = [];
  anchor = null;
  setExpanded({ ...expanded, [scopeId]: true });
  if (!reviewsShown(scopeId)) reviewsOpen = { ...reviewsOpen, [scopeId]: true };
}

function stopSelecting() {
  selectingFor = null;
  selected = [];
  anchor = null;
}

/**
 * The PR reviews group of a scope (or of the No workspace section, keyed by its scope). Folding it drops its rows from
 * a running selection: the bar counts the rows on screen, and only those.
 */
function toggleReviews(key: string, open: boolean) {
  reviewsOpen = { ...reviewsOpen, [key]: open };
  writeSize(`railReviewsFolded.${key}`, open ? 0 : 1);
  if (open || query.trim()) return;
  const hidden = new Set((reviewsByScope.get(key) ?? []).map((session) => session.id));
  if (hidden.size > 0) setSelected(selected.filter((id) => !hidden.has(id)));
}

/** A selection that empties out ends the bulk mode: an empty bar has nothing to act on. */
function setSelected(next: string[]) {
  if (next.length === 0 && selected.length > 0) stopSelecting();
  else selected = next;
}

/**
 * The rows of one scope that ticking can reach, top to bottom as they are on screen: a row of a folded group is not
 * drawn, so it is not here. Rows carry their id at rest, so Shift+click can read the range before select mode starts.
 */
const visiblePickIds = (scopeId: string): string[] =>
  [...document.querySelectorAll<HTMLElement>('[data-pick-id]')].filter((row) => row.dataset.pickScope === scopeId).map((row) => row.dataset.pickId!);

/**
 * A click on a row's tick, or on a row with Shift or Ctrl/Cmd held, or on any row while selecting. Outside select mode it
 * starts it with that row ticked; inside, a plain click toggles, Ctrl toggles, Shift takes the range from the anchor.
 * With no anchor, Shift measures from the open session (the highlighted row), also when it starts select mode.
 */
function pickRow(scopeId: string, id: string, keys?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) {
  const inScope = selectingFor === scopeId;
  // Read the rows first: starting select mode redraws the rail (and opens the PR reviews group).
  const order = visiblePickIds(scopeId);
  const open = store.scopeId === scopeId && !store.draft ? store.sessionId : null;
  if (!inScope) startSelecting(scopeId);
  const next = pickRowState({ selected: inScope ? selected : [], anchor: inScope ? anchor : null }, id, order, keys, open);
  anchor = next.anchor;
  setSelected([...next.selected]);
}

/** Ctrl/Cmd+A while selecting ticks every row on screen, unless the user is typing somewhere. */
function selectVisible(event: KeyboardEvent) {
  if (!selectingFor || event.key.toLowerCase() !== 'a' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.defaultPrevented) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"], [role="textbox"]')) return;
  event.preventDefault();
  const next = pickAll({ selected, anchor }, visiblePickIds(selectingFor));
  selected = [...next.selected];
}

/** Shift+mousedown would stretch the browser's text selection across the rows: a pick click is not a text selection. */
function keepTextUnselected(event: MouseEvent) {
  if (!isPickClick(event)) return;
  if ((event.target as HTMLElement | null)?.closest('.hz-sess-open, .hz-sess-pick, .ws-launched-open, .ws-launched-pick, .hz-card')) event.preventDefault();
}

function selectAllSessions(scopeId: string, sessions: SessionSummary[]) {
  if (selectingFor !== scopeId) return;
  setSelected(selected.length === sessions.length ? [] : sessions.map((session) => session.id));
}

/** Working sessions among the selected rows: they are named in the bar and asked about before they are removed. */
function workingPicked(sessions: SessionSummary[]): number {
  return workingCount(sessions.filter((session) => selected.includes(session.id)));
}
const workingText = (count: number): string => `${count} working session${count === 1 ? '' : 's'}`;

async function deleteSelected(scope: Scope, sessions: SessionSummary[]) {
  const ids = selected.filter((id) => sessions.some((session) => session.id === id));
  if (ids.length === 0) return;
  const count = `${ids.length} session${ids.length === 1 ? '' : 's'}`;
  const working = workingPicked(sessions);
  const warning = working > 0 ? `Includes ${workingText(working)}, still in progress.\n\n` : '';
  if (!(await confirmAction({ title: `Delete ${count} from ${scope.label}?`, body: `${warning}Their chats are removed for good; worktrees on disk stay.${scope.openspec ? ' Their cost stays in the totals of their changes.' : ''}`, action: 'Delete', tone: 'danger' }))) return;
  bulkBusy = scope.id;
  stopSelecting();
  try {
    await store.deleteSessions(ids);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    bulkBusy = null;
  }
}

async function archiveSelected(scope: Scope, sessions: SessionSummary[]) {
  const ids = selected.filter((id) => sessions.some((session) => session.id === id));
  if (ids.length === 0) return;
  // Archiving is undoable, so it only asks when a working session is in the pick.
  const working = workingPicked(sessions);
  if (working > 0 && !(await confirmAction({ title: `Archive ${ids.length} session${ids.length === 1 ? '' : 's'} from ${scope.label}?`, body: `Includes ${workingText(working)}, still in progress. Archived sessions leave the list and stop their background commands.`, action: 'Archive', icon: 'archive', tone: 'danger' }))) return;
  bulkBusy = scope.id;
  stopSelecting();
  try {
    const done = await store.archiveSessions(ids);
    if (done < ids.length) store.toast('warn', `${done} of ${ids.length} sessions archived; the others cannot be archived.`);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    bulkBusy = null;
  }
}

async function deleteArchived(scope: Scope, sessions: SessionSummary[], key = scope.id, where = scope.label) {
  if (sessions.length === 0) return;
  const count = `${sessions.length} archived session${sessions.length === 1 ? '' : 's'}`;
  if (!(await confirmAction({ title: `Delete all ${count} in ${where}?`, body: `Their chats are removed for good; worktrees on disk stay.${scope.openspec ? ' Their cost stays in the totals of their changes.' : ''}`, action: 'Delete all', tone: 'danger' }))) return;
  bulkBusy = key;
  try {
    await store.deleteSessions(sessions.map((session) => session.id));
    archivedOpen = { ...archivedOpen, [key]: false };
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    bulkBusy = null;
  }
}

function focusOnMount(node: HTMLInputElement) {
  node.focus();
  node.select();
}

/** The raw id, so it can be handed to another session's agent tools. */
async function copySessionId(session: SessionSummary) {
  menu = null;
  try {
    await navigator.clipboard?.writeText(session.id);
    store.toast('info', 'Session ID copied');
  } catch {
    store.toast('warn', 'The clipboard is not available here');
  }
}

function startSessionRename(session: SessionSummary, shown: string) {
  menu = null;
  if (session.openspec?.stage || leadRole(session)) return;
  renamingSession = session.id;
  renameSessionText = shown;
}

function cancelSessionRename(shown: string) {
  renameSessionText = shown;
  renamingSession = null;
}

async function finishSessionRename(session: SessionSummary, shown: string) {
  const text = renameSessionText.trim();
  renamingSession = null;
  if (!text || text === shown) return;
  try {
    await store.renameSession(session.id, text);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

/** A group's archived sessions, narrowed by the search; the groups that are shown own theirs, the scope's list gets the rest. */
const groupArchived = (group: RailGroup): SessionSummary[] => {
  const list = group.archived ?? [];
  return query.trim() ? list.filter((session) => matches(session.title)) : list;
};
/**
 * Whether a group has a row in the rail: its own sessions, one of its archived sessions (its archive row lives inside
 * it now, and a search that matches an archived title must still reveal it), or, quietly, an empty change with nothing
 * to list. The last one only without a search: a query that matches nothing leaves no empty header behind.
 */
/**
 * What a workspace row's marks say, as words: a narrow rail hides them (see the container query in the styles), so the
 * row's tooltip and description carry the news instead of losing it. Null when there is nothing to say, which leaves the
 * row without a tooltip of its own (its name still has one: the folder's path).
 */
function rowNews(status: SummaryCounts, unread: number, open: boolean): string | undefined {
  const parts: string[] = [];
  if (status.needs > 0) parts.push(status.approvals > 0 ? 'a session asks for a tool permission' : 'a session waits for your answer');
  if (status.failed > 0) parts.push('a session failed or was interrupted');
  if (status.running > 0) parts.push(`${status.running} session${status.running === 1 ? ' is' : 's are'} working`);
  if (!open && unread > 0) parts.push(`${unread} finished session${unread === 1 ? '' : 's'} you have not read`);
  return parts.length ? parts.join(' · ') : undefined;
}

/** The row group's accessible name: the workspace and, when it has any, the news its marks would show. */
const groupNews = (label: string, status: SummaryCounts, unread: number, open: boolean): string => {
  const news = rowNews(status, unread, open);
  return news ? `${label}, ${news}` : label;
};

const groupShown = (group: RailGroup): boolean => group.sessions.length > 0 || groupArchived(group).length > 0
  || (!query.trim() && !!group.keepEmpty);

function toggleMenu(kind: 'scope' | 'new' | 'session' | 'archived' | 'shared', id: string) {
  const next = menu && menu.kind === kind && menu.id === id ? null : { kind, id };
  menu = next;
}

/**
 * A non-change group's plain head (and the fallback for a change with no card): "Other" folds; a change head picks that
 * change for the OpenSpec panel and folds.
 */
function pickGroup(scopeId: string, group: RailGroup): void {
  const open = !groupClosed[`${scopeId}\n${group.key}`];
  groupClosed = { ...groupClosed, [`${scopeId}\n${group.key}`]: open };
  if (group.key === OTHER_GROUP) return;
  progressView.choose(scopeId, group.key);
}

/**
 * A change card click: always expand its sessions and pick the change for the OpenSpec panel, then let the Change Master
 * card open its own session.
 */
function openChangeCard(scopeId: string, group: RailGroup): void {
  const key = `${scopeId}\n${group.key}`;
  if (groupClosed[key]) groupClosed = { ...groupClosed, [key]: false };
  progressView.choose(scopeId, group.key);
}

/** The + on a change group: a plain session tagged with that change, opened with the composer ready (no stage). */
function startInChange(scopeId: string, change: string): void {
  store.newSessionIn(scopeId, { change, stage: null });
}

async function newTopLevel() {
  if (newBusy) return;
  newBusy = true;
  // The new session shows under "No workspace": open the section, even when that scope was already selected.
  if (!noWorkspaceOpen) toggleNoWorkspace();
  try {
    await store.newTopLevelSession();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    newBusy = false;
  }
}

/** The + on a row: a new session inside that repo or folder. */
function startIn(id: string) {
  menu = null;
  stopSelecting();
  store.newSessionIn(id);
}

/** A click on a workspace row always flips its list; a row that is not the open workspace is also opened. */
function clickScope(scope: Scope) {
  toggleOpen(scope);
  void openWorkspace(scope.id);
}

/** A workspace row opens the workspace's Workspace Master (the one its Workspace Master button opens); if that fails, the workspace itself. */
async function openWorkspace(id: string) {
  if (store.scopeId === id) {
    if (openingWorkspace && busyId === openingWorkspace.id) busyId = null;
    openingWorkspace = null;
    await store.openWorkspaceFromRail(id);
    return;
  }
  const request = { id };
  openingWorkspace = request;
  stopSelecting();
  busyId = id;
  try {
    await store.openWorkspaceFromRail(id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    if (openingWorkspace === request) {
      openingWorkspace = null;
      if (busyId === id) busyId = null;
    }
  }
}

async function openSession(scopeId: string, session: SessionSummary) {
  if (session.sharedId) {
    openShared(session.sharedId);
    return;
  }
  menu = null;
  openingId = session.id;
  // A Change Master task in a sibling repo is filed in the master's scope but opens in its own (ADR-0106).
  scopeId = session.scopeId || scopeId;
  try {
    await store.openSession(scopeId, session.id);
  } finally {
    openingId = null;
  }
}

async function sessionAction(session: SessionSummary, kind: 'archive' | 'restore' | 'delete') {
  menu = null;
  // The Workspace Master and the Change Masters are permanent: the menu does not offer these, and nothing else may do it either.
  if (kind !== 'restore' && leadRole(session)) return;
  if (kind === 'delete' && !(await confirmAction({ title: `Delete “${shownTitle(session.scopeId, session)}”?`, body: 'The chat is removed for good; its worktree stays on disk.', action: 'Delete session', tone: 'danger' }))) return;
  busyId = session.id;
  try {
    if (kind === 'archive') await store.archiveSession(session.id, true);
    if (kind === 'restore') {
      // Open first: an OpenSpec folder puts a finished session that is not open straight back as an earlier one.
      await store.openSession(session.scopeId, session.id);
      await store.archiveSession(session.id, false);
    }
    if (kind === 'delete') await store.deleteSession(session.id);
  } catch (error) {
    // A lead cannot be deleted or archived; say why instead of failing silently.
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busyId = null;
  }
}

/** Removes the local row of a moved session; the shared session on the server is left alone. */
async function removeSharedRow(session: SessionSummary) {
  menu = null;
  if (!(await confirmAction({
    title: `Remove the row for “${shownTitle(session.scopeId, session)}”?`,
    body: 'The shared session stays on the server; only this row on this computer is removed.',
    action: 'Remove row',
    tone: 'danger',
  }))) return;
  busyId = session.id;
  try {
    const remoteId = session.sharedId;
    await store.deleteSession(session.id);
    if (remoteId && sharedView.activeId === remoteId) sharedView.clear();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busyId = null;
  }
}

/** Whether the session finished a turn the user has not looked at since. */
const sessionUnread = (session: SessionSummary) => isUnread(session, store.seenSessions(session.scopeId));

function toggleSessionUnread(session: SessionSummary) {
  menu = null;
  if (sessionUnread(session)) store.markSessionSeen(session);
  else store.markSessionUnread(session);
}

/** Opens the Clear dialog for a lead card; ordinary sessions clear from their own chat menu. */
function openClear(session: SessionSummary) {
  menu = null;
  if (!leadRole(session)) return;
  clearTarget = session;
}

function clearLeadView() {
  const target = clearTarget;
  clearTarget = null;
  if (!target) return;
  setClearedAt(target.id, new Date().toISOString());
  store.markSessionSeen(target);
}

/** Delete history for a lead: clears its conversation in place; the lead stays in the rail, empty. */
async function forgetLead(options: { launched: boolean }) {
  const target = clearTarget;
  clearTarget = null;
  if (!target || !leadRole(target)) return;
  // A lead is never deleted, even if it appeared in the launched list.
  const launchedIds = options.launched
    ? store.sessionIndex.launched(target).filter((item) => !leadRole(item)).map((item) => item.id)
    : [];
  busyId = target.id;
  try {
    if (launchedIds.length) await store.deleteSessions(launchedIds);
    await store.clearHistory(target.id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    if (busyId === target.id) busyId = null;
  }
}

function startRename(id: string, label: string) {
  menu = null;
  renaming = id;
  renameText = label;
}

async function finishRename(id: string) {
  if (renaming !== id || busyId === id) return;
  const text = renameText.trim();
  if (!text) return;
  if (text === store.scope(id)?.label) {
    renaming = null;
    return;
  }
  // The new name shows at once; when the engine refuses it, the old one comes back with the reason.
  renaming = null;
  try {
    await store.renameScope(id, text);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function remove(id: string, label: string) {
  menu = null;
  if (!(await confirmAction({ title: `Remove the workspace “${label}”?`, body: 'Its folder, sessions and worktrees stay on disk. Its artifacts and its own settings in howlness are deleted.', action: 'Remove workspace', tone: 'danger' }))) return;
  try {
    await store.removeScope(id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

/** Takes a repo out of its multi-repo workspace: it stays in the rail as a normal workspace, sessions and all. */
async function leaveGroup(group: Scope, member: Scope) {
  menu = null;
  try {
    await store.setMultiRepoMembers(group.id, (group.members ?? []).filter((id) => id !== member.id));
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

/** Which half of a row the pointer is over, so a drop lands above or below that row. */
function dropSide(event: DragEvent, row: HTMLElement): 'before' | 'after' {
  const bounds = row.getBoundingClientRect();
  return event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
}

function endDrag() {
  dragId = null;
  dropPlan = null;
}

/** Puts the dragged row where the plan says: a repo among its group's repos, anything else among the top-level rows. */
async function drop(plan: ScopeDrop) {
  endDrag();
  // Dropped back where it was: no request, and no refresh that would flicker the rail.
  if (plan.unchanged) return;
  try {
    if (plan.group) await store.setMultiRepoMembers(plan.group, plan.ids);
    else await store.reorderScopes(plan.ids);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

/** Sessions can be dragged in the whole list: not while a search narrows it, nor while they are multi-selected. */
const reorderable = (scopeId: string): boolean => !query.trim() && selectingFor !== scopeId;

function startSessionDrag(event: DragEvent, scopeId: string, session: SessionSummary) {
  dragSession = { id: session.id, scopeId };
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', session.title);
  }
}

/** The block's own row: `data-block` is on every row of a block, and the first one is its top-level row. */
const blockRow = (event: DragEvent, rootId: string): HTMLElement | null =>
  (event.currentTarget as HTMLElement | null)?.closest('ul.hz-sess-list')?.querySelector<HTMLElement>(`[data-block="${rootId}"]`) ?? null;

function overSession(event: DragEvent, scopeId: string, rootId: string) {
  event.preventDefault();
  if (!dragSession || dragSession.scopeId !== scopeId || dragSession.id === rootId) {
    sessionDrop = null;
    return;
  }
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  const root = blockRow(event, rootId);
  if (!root) return;
  const bounds = root.getBoundingClientRect();
  // Above the middle of the block's own row is above the block; lower than that is below it and what it launched.
  const side = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
  if (sessionDrop?.rootId !== rootId || sessionDrop.side !== side) sessionDrop = { scopeId, rootId, side };
}

function leaveSession(event: DragEvent, rootId: string) {
  if (sessionDrop?.rootId !== rootId) return;
  const next = event.relatedTarget as Node | null;
  if (next && (event.currentTarget as HTMLElement).contains(next)) return;
  sessionDrop = null;
}

function endSessionDrag() {
  dragSession = null;
  sessionDrop = null;
}

/** Drops the dragged block above or below the block under the pointer, and keeps the rail's order on this machine. */
function dropSessionOn(scopeId: string, blocks: RailBlock[]) {
  const moving = dragSession;
  const at = sessionDrop;
  endSessionDrag();
  if (!moving || !at || moving.scopeId !== scopeId || at.scopeId !== scopeId) return;
  const roots = moveBlock(blocks.map((block) => block.rootId), moving.id, at.rootId, at.side);
  // Dropped back where it was: nothing to write, and no re-render of the list.
  if (roots.every((id, index) => id === blocks[index]?.rootId)) return;
  const rows = new Map(blocks.map((block) => [block.rootId, block.rows.map((row) => row.session.id)]));
  sessionOrder = { ...sessionOrder, [scopeId]: roots.flatMap((id) => rows.get(id) ?? []) };
  writeSessionOrder(sessionOrder);
}

/** What a row needs to be a drag handle: its block, the drop line it shows, and the drop it belongs to. */
function rowDrag(scopeId: string, blocks: RailBlock[], block: RailBlock, row: { session: SessionSummary; nested: boolean }) {
  if (!reorderable(scopeId)) return null;
  const side = sessionDrop?.scopeId === scopeId && sessionDrop.rootId === block.rootId ? sessionDrop.side : null;
  let mark: 'before' | 'after' | null = null;
  if (side === 'before' && row.session.id === block.rootId) mark = 'before';
  else if (side === 'after' && row.session.id === block.lastId) mark = 'after';
  // A launched session follows its launcher: it is never dragged out from under it, nor dropped elsewhere as its own block.
  return { rootId: block.rootId, mark, movable: !row.nested, drop: () => dropSessionOn(scopeId, blocks) };
}

/** The change's repo short names, when the rail has loaded them (null keeps the stored subject unchanged). */
function shortNamesOf(scopeId: string, session: SessionSummary): ReadonlyMap<string, string> | null {
  const change = session.openspec?.change;
  if (!change) return null;
  scopeId = store.sessionIndex.changeHome(session) ?? scopeId;
  return railRepos.names(scopeId, change);
}

/** The stage's subject with its linked repo/service names shortened the way the OpenSpec views name them. */
function shortSubjectOf(scopeId: string, session: SessionSummary): string | undefined {
  const subject = session.openspec?.subject;
  if (!subject) return undefined;
  const names = shortNamesOf(scopeId, session);
  return names ? shortSubject(subject, names) : subject;
}

/** A session's label with the subject's repo names shortened (the stored subject stays as it is for matching runs). */
function shownTitle(scopeId: string, session: SessionSummary): string {
  return shortSessionTitle(session, shortNamesOf(scopeId, session));
}
</script>

<svelte:window
  ondrop={(event) => { if (dragId) { event.preventDefault(); endDrag(); } }}
  ondragend={() => { endDrag(); endSessionDrag(); }}
  onclick={(event) => {
    const target = event.target as HTMLElement | null;
    if (menu && target && !target.closest('.ws-head-menu')) menu = null;
  }}
  onmousedown={keepTextUnselected}
  onkeydown={(event) => { if (event.key === 'Escape') { menu = null; if (selectingFor) stopSelecting(); } else selectVisible(event); }} />

{#snippet unreadMenuItem(session: SessionSummary)}
  {#if sessionUnread(session)}
    <MenuItem onclick={() => toggleSessionUnread(session)}>
      <Icon name="check" size={14} />Mark as read
    </MenuItem>
  {:else}
    <MenuItem onclick={() => toggleSessionUnread(session)}>
      <Icon name="circle-dot" size={14} />Mark as unread
    </MenuItem>
  {/if}
{/snippet}

{#snippet sessionMenu(session: SessionSummary, kind: 'session' | 'archived', rename: string | null = null)}
  {@const pointer = !!session.sharedId}
  {@const renameLabel = pointer ? null : rename}
  {@const menuLabel = shownTitle(session.scopeId, session)}
  <span class="ws-head-menu hz-sess-menu">
    <button type="button" class="hz-sess-more" aria-label={`Actions for ${menuLabel}`}
      title={kind === 'archived' ? 'Restore, copy id or delete' : pointer ? 'Open on the shared server or remove the row' : leadRole(session) ? 'Open, copy id, mark as read or clear' : session.openspec?.stage ? 'Open, copy id, archive or delete' : 'Open, copy id, rename, archive or delete'}
      aria-expanded={menu?.kind === kind && menu.id === session.id}
      onclick={() => toggleMenu(kind, session.id)}>
      {#if busyId === session.id}<Spinner size={10} />{:else}<Icon name="more" size={13} stroke={2} />{/if}
    </button>
    {#if menu?.kind === kind && menu.id === session.id}
      <Menu lift>
        {#if kind === 'session' && pointer}
          <MenuItem onclick={() => { menu = null; openShared(session.sharedId!); }}>
            <Icon name="message-square" size={14} />Open on shared server
          </MenuItem>
          <MenuItem action="copy" onclick={() => copySessionId(session)}>
            Copy session ID
          </MenuItem>
          <MenuItem action="remove" disabled={busyId === session.id} onclick={() => void removeSharedRow(session)}>
            Remove row…
          </MenuItem>
        {:else if kind === 'archived'}
          <MenuItem onclick={() => sessionAction(session, 'restore')}>
            <Icon name="archive-restore" size={14} />Restore
          </MenuItem>
          <MenuItem action="copy" onclick={() => copySessionId(session)}>
            Copy session ID
          </MenuItem>
          {@render unreadMenuItem(session)}
        {:else}
          <MenuItem onclick={() => openSession(session.scopeId, session)}>
            <Icon name="message-square" size={14} />Open
          </MenuItem>
          <MenuItem action="copy" onclick={() => copySessionId(session)}>
            Copy session ID
          </MenuItem>
          {@render unreadMenuItem(session)}
          {#if leadRole(session)}
            <MenuItem title="Clear the view, or delete the history" onclick={() => openClear(session)}>
              <Icon name="eraser" size={14} />Clear…
            </MenuItem>
          {/if}
          {#if renameLabel !== null && !session.openspec?.stage && !leadRole(session)}
            <MenuItem action="edit" onclick={() => startSessionRename(session, renameLabel)}>
              Rename…
            </MenuItem>
          {/if}
          {#if canMoveToShared(session, sharedConnection.ready) && !leadRole(session)}
            <MenuItem action="move-shared" disabled={movingSharedId === session.id || session.state === 'running' || sharedConnection.running}
              title={session.state === 'running' ? 'Stop the running turn first' : sharedConnection.running ? 'Wait for the shared turn to finish' : undefined}
              onclick={() => void moveToShared(session)}>
              Move to shared server…
            </MenuItem>
          {/if}
          {#if !leadRole(session)}
            <MenuItem action="archive" onclick={() => sessionAction(session, 'archive')}>
              Archive
            </MenuItem>
          {/if}
        {/if}
        {#if !leadRole(session)}
          <MenuItem action="delete" onclick={() => sessionAction(session, 'delete')}>
            Delete…
          </MenuItem>
        {/if}
      </Menu>
    {/if}
  </span>
{/snippet}

{#snippet sharedRowMenu(session: SharedSessionInfo, working: boolean)}
  <span class="ws-head-menu hz-sess-menu">
    <button type="button" class="hz-sess-more" aria-label={`Actions for ${session.title || 'Untitled session'}`}
      data-tip="Duplicate to local" aria-expanded={menu?.kind === 'shared' && menu.id === session.id}
      onclick={() => toggleMenu('shared', session.id)}>
      {#if duplicatingId === session.id}<Spinner size={10} />{:else}<Icon name="more" size={13} stroke={2} />{/if}
    </button>
    {#if menu?.kind === 'shared' && menu.id === session.id}
      <Menu lift>
        <MenuItem action="duplicate-local" disabled={working || duplicatingId === session.id}
          title={working ? 'Wait for the shared turn to finish' : undefined}
          onclick={() => void duplicateShared(session)}>
          Duplicate to local
        </MenuItem>
      </Menu>
    {/if}
  </span>
{/snippet}

{#snippet stageTag(scopeId: string, session: SessionSummary, showIcon = true)}
  {@const stageName = session.openspec!.stage}
  <span class={`hz-sess-stage ${stageName ? stageChipClass(stageName) : ''}`} class:superseded={superseded.has(session.id)}
    class:hz-stage-official={!!stageName && isOpenSpecStage(stageName)}
    title={`OpenSpec change ${session.openspec!.change}${session.openspec!.stage ? `, stage ${session.openspec!.stage}` : ''}${session.openspec!.subject ? ` (${shortSubjectOf(scopeId, session) ?? ''})` : ''}${superseded.has(session.id) ? '\nReplaced by a newer run of this stage' : ''}`}>{#if session.openspec!.stage && showIcon}{@const icon = stageIconName(session.openspec!.stage)}{#if icon}<Icon name={icon} size={9} stroke={2} />{/if}{/if}{session.openspec!.stage ?? 'change'}</span>
{/snippet}

<!--
  A stage session has no title: what it is (the stage), which run it is when the stage alone does not say (a Runbook's
  env and repo), and when it last did something stand in its place. The subject's full text is the row's tooltip.
-->
{#snippet stageSubject(scopeId: string, session: SessionSummary)}
  {#if session.openspec?.subject}<span class="hz-sess-subject">{rowSubject(shortSubjectOf(scopeId, session) ?? '')}</span>{/if}
{/snippet}

<!-- The row's leading slot: what the session is (its stage's icon, or its own emoji). Under a Master it is a bead on the thread. -->
{#snippet rowGlyph(session: SessionSummary)}
  {@const icon = stageIconName(session.openspec?.stage)}
  {#if icon}<span class="hz-sess-glyph" aria-hidden="true"><Icon name={icon} size={13} stroke={2} /></span>
  {:else if session.emoji}<span class="hz-sess-emoji" aria-hidden="true">{session.emoji}</span>{/if}
{/snippet}

{#snippet rowTrail(session: SessionSummary, mark: ReturnType<typeof stateMark>, archived: boolean, withAge: boolean)}
  {#if !archived && session.contact}<ContactMark {session} />{/if}
  {#if !archived}<SubagentMark activity={subagentActivity.get(session.id)} />{/if}
  <QueuedMark count={session.queued ?? 0} />
  <!-- The state sits at the row's right end, before the age: the left slot says what the session is. -->
  {#if mark}<span class="hz-sess-state"><StateMark state={mark} check={false} unread={mark === 'done' && sessionUnread(session)} seed={session.id} approval={awaitsApproval(session)} title={mark === 'needs' ? waitingText(session) : undefined} /></span>{/if}
  {#if withAge}{@render stageAge(session)}{/if}
{/snippet}

{#snippet bulkCount(selectable: SessionSummary[])}
  {@const working = workingPicked(selectable)}
  <span class="hz-bulk-count">{selected.length} selected{#if working > 0}<span class="hz-bulk-working">{' · '}{working} working</span>{/if}</span>
{/snippet}

{#snippet stageAge(session: SessionSummary)}
  <span class="hz-sess-age" class:superseded={superseded.has(session.id)}>{sessionAge(session)}</span>
{/snippet}

{#snippet sessionMenuFor(session: SessionSummary)}
  {@render sessionMenu(session, 'session', session.openspec?.stage ? null : session.title || 'Untitled session')}
{/snippet}

{#snippet archivedOfGroup(scope: Scope, group: RailGroup)}
  {@const groupDone = groupArchived(group)}
  {@const doneKey = `${scope.id}\n${group.key}\narchived`}
  {@const describe = selectingFor === scope.id ? undefined : group.describe}
    {#if groupDone.length > 0}
      <li class="hz-sess-archived">
        <button type="button" class="hz-archived-toggle" aria-expanded={!!archivedOpen[doneKey] || !!query.trim()}
          onclick={() => (archivedOpen = { ...archivedOpen, [doneKey]: !archivedOpen[doneKey] })}>
          <Icon name={archivedOpen[doneKey] || query.trim() ? 'chevron-down' : 'chevron-right'} size={11} />
          <span>Archived</span>
          <span class="hz-sess-count">{groupDone.length}</span>
        </button>
        <button type="button" class="hz-archived-clear" disabled={bulkBusy === doneKey}
          aria-label={`Delete all ${groupDone.length} archived session${groupDone.length === 1 ? '' : 's'} of ${group.label}`}
          title={`Delete all archived sessions of ${group.label}`}
          onclick={() => void deleteArchived(scope, groupDone, doneKey, group.label)}>
          {#if bulkBusy === doneKey}<Spinner size={10} />{:else}<Icon name="trash" size={11} />{/if}
        </button>
      </li>
      {#if archivedOpen[doneKey] || query.trim()}
        {#each groupDone as session (session.id)}
          {#if describe}
            {@render sessionCard(scope.id, session, describe(session), true)}
          {:else}
            {@render sessionRow(scope.id, session, true)}
          {/if}
        {/each}
      {/if}
    {/if}
{/snippet}

{#snippet draftRow(scopeId: string, describe?: (session: SessionSummary) => RailRowInfo)}
  {@const landing = store.draftSession}
  <!-- The session being composed: the "New session" row until the engine knows the session, then that same row is the
       session's real row while the selection catches up. It is never drawn a second time beside it. -->
  {#if landing && landing.scopeId === scopeId}
    {#if describe}
      {@render sessionCard(scopeId, landing, describe(landing), false, true)}
    {:else}
      {@render sessionRow(scopeId, landing, false, false, null, true)}
    {/if}
  {:else}
    <li class="hz-sess on hz-sess-draft">
      <button type="button" class="hz-sess-open" aria-current="true" title="This session starts when you send its first prompt"
        onclick={() => { store.scopeView = 'sessions'; }}>
        <span class="hz-sess-mark"><Icon name="message-square-plus" size={11} /></span>
        <span class="hz-sess-body">
          <span class="hz-sess-line"><span class="hz-sess-name">New session</span></span>
        </span>
      </button>
      <span class="hz-sess-pencil">
        <IconButton bare icon="x" size="sm" label="Discard this new session"
          onclick={() => { store.cancelDraft(); void store.selectScope(scopeId); }} />
      </span>
    </li>
  {/if}
{/snippet}

{#snippet sessionRow(scopeId: string, session: SessionSummary, archived = false, nested = false,
  drag: { rootId: string; mark: 'before' | 'after' | null; movable: boolean; drop: () => void } | null = null, landing = false, tile = false)}
  {@const active = landing || (!archived && (session.sharedId ? sharedView.activeId === session.sharedId : store.scopeId === (session.scopeId || scopeId) && store.sessionId === session.id))}
  {@const selecting = !archived && selectingFor === scopeId}
  {@const checked = selecting && selected.includes(session.id)}
  {@const mark = archived || session.sharedId ? '' : stateMark(session)}
  {@const stage = session.openspec?.stage}
  {@const stageOfficial = !!stage && isOpenSpecStage(stage)}
  {@const stageTime = stage ? `Started ${new Date(session.createdAt).toLocaleString()}\nLast active ${fmtTime(session.state === 'running' ? session.updatedAt : session.lastTurnEndedAt ?? session.updatedAt)}` : undefined}
  <li class="hz-sess {stage ? stageClass(stage) : ''}" class:hz-tile={tile} class:hz-bare={tile && !stage && !session.emoji} class:hz-stage-official={stageOfficial}
    class:hz-sess-renaming={tile && renamingSession === session.id && !archived && !stage}
    class:unread={!archived && sessionUnread(session)} class:on={active && !selecting} class:checked={checked} class:dim={archived || session.kind === 'temporary'}
    class:hz-sess-archived-row={archived} class:hz-sess-selecting={selecting} class:hz-sess-nested={nested}
    class:menu-open={menu?.kind !== 'scope' && menu?.id === session.id}
    class:dragging={!!drag && dragSession?.id === session.id} class:drop-before={drag?.mark === 'before'} class:drop-after={drag?.mark === 'after'}
    draggable={!!drag?.movable && renamingSession !== session.id}
    data-block={drag?.rootId}
    data-pick-id={selecting || (!archived && !landing && !session.sharedId) ? session.id : undefined}
    data-pick-scope={scopeId}
    ondragstart={(event) => { if (drag?.movable) startSessionDrag(event, scopeId, session); }}
    ondragover={(event) => { if (drag) overSession(event, scopeId, drag.rootId); }}
    ondragleave={(event) => { if (drag) leaveSession(event, drag.rootId); }}
    ondrop={(event) => { if (!drag) return; event.preventDefault(); drag.drop(); }}
    ondragend={() => endSessionDrag()}>
    {#if selecting}
      <!-- The tick is drawn in the state mark's slot and the whole row is the checkbox: one control, and the title
           keeps its place whether the row is being hovered, selected or neither. -->
      <span class="hz-sess-tick" aria-hidden="true"><SelectionTick {checked} /></span>
      <button type="button" class="hz-sess-open" role="checkbox" aria-checked={checked}
        aria-label={`${checked ? 'Deselect' : 'Select'} ${shownTitle(scopeId, session) || 'Untitled session'}`}
        title={hoverTitle(session, shownTitle(scopeId, session), stageTime ?? '')}
        onclick={(event) => pickRow(scopeId, session.id, event)}>
        <span class="hz-sess-mark"></span>
        <span class="hz-sess-body">
          <span class="hz-sess-line">
            {#if stage}
              {@render stageTag(scopeId, session, false)}
              {@render stageSubject(scopeId, session)}
            {:else}
              <span class="hz-sess-name">{session.title || 'Untitled session'}</span>
            {/if}
            <!-- Selecting never hides what a session is doing: a working one must stay recognisable before it is archived or deleted. -->
            {@render rowTrail(session, mark, false, !!stage || tile)}
          </span>
          {#if session.openspec && !stage && !tile}<span class="hz-sess-agent">{@render stageTag(scopeId, session, !tile)}</span>{/if}
        </span>
      </button>
    {:else if renamingSession === session.id && !archived && !stage}
      <input class="ws-card-rename hz-sess-rename" value={renameSessionText} maxlength="120" aria-label="Session name"
        use:focusOnMount
        oninput={(event) => (renameSessionText = event.currentTarget.value)}
        onblur={() => void finishSessionRename(session, session.title || 'Untitled session')}
        onkeydown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') cancelSessionRename(session.title || 'Untitled session');
        }} />
    {:else}
      {#if !archived}
        <button type="button" class="hz-sess-pick" aria-label={`Select ${shownTitle(scopeId, session) || 'Untitled session'}`}
          title="Select this session" draggable="false"
          onclick={(event) => { event.stopPropagation(); pickRow(scopeId, session.id, event); }}>
          <SelectionTick />
        </button>
      {/if}
      <button type="button" class="hz-sess-open" aria-label={stage ? shownTitle(scopeId, session) : undefined}
        aria-current={active && !selecting ? 'true' : undefined}
        title={hoverTitle(session, shownTitle(scopeId, session), stageTime ?? '')}
        onclick={(event) => { if (!archived && !landing && !session.sharedId && isPickClick(event)) pickRow(scopeId, session.id, event); else void openSession(scopeId, session); }}>
        <span class="hz-sess-mark">
          {#if openingId === session.id}
            <Spinner size={10} />
          {:else if archived}
            <Icon name="archive" size={11} />
          {:else if session.sharedId}
            <Icon name="plug" size={11} />
          {:else}
            {@render rowGlyph(session)}
          {/if}
        </span>
        <span class="hz-sess-body">
          <span class="hz-sess-line">
            {#if stage}
              {@render stageTag(scopeId, session, archived)}
              {@render stageSubject(scopeId, session)}
            {:else}
              {#if archived && session.emoji}<span class="hz-sess-emoji" aria-hidden="true">{session.emoji}</span>{/if}
              <span class="hz-sess-name" role="presentation" ondblclick={(event) => { event.stopPropagation(); if (!archived && !session.sharedId) startSessionRename(session, session.title || 'Untitled session'); }}>{session.title || 'Untitled session'}</span>
              {#if session.sharedId}<span class="hz-shared-tag" data-tip={`Moved to ${sharedConnection.url || 'the shared server'}`}><Icon name="plug" size={9} /><span>Shared</span></span>{/if}
            {/if}
            {@render rowTrail(session, mark, archived, !!stage || tile)}
          </span>
          {#if session.openspec && !stage && !tile}
            <!-- The stage says what the session is for; the agent behind it is not shown in the rail. -->
            <span class="hz-sess-agent">
              {@render stageTag(scopeId, session, !tile)}
              {#if session.launchedBy}<Icon name="orbit" size={9} />{/if}
            </span>
          {/if}
        </span>
      </button>
      {#if !archived && sessionUnread(session)}
        <span class="hz-new-tag" title={`New answer, finished ${fmtTime(session.lastTurnEndedAt ?? session.updatedAt)}`}>new</span>
      {/if}
      {#if !archived && !stage && !leadRole(session) && !session.sharedId}
        <span class="hz-sess-pencil">
          <IconButton bare action="edit" size="sm" label="Rename this session" onclick={() => startSessionRename(session, session.title || 'Untitled session')} />
        </span>
      {/if}
      {@render sessionMenu(session, archived ? 'archived' : 'session', archived || stage ? null : session.title || 'Untitled session')}
    {/if}
  </li>
{/snippet}

<!--
  The PR reviews of a scope (or of No workspace): a quiet heading per Jira key its reviews carry, with that key's
  review sessions under it; reviews with no key stay listed as they were, under the PR reviews fold.
-->
{#snippet reviewRows(scopeId: string, sessions: SessionSummary[])}
  {@const grouped = groupReviewSessionsByJira(sessions, store.reviews)}
  {#each grouped.groups as group (group.key)}
    <li class="hz-jira-group">
      {#if jiraUrl(group.key, { jiraBase })}
        <button type="button" class="hz-jira-head hz-jira-link" aria-label={`Open Jira issue ${group.key}`}
          data-tip={`Open ${group.key} on Jira in your browser`} onclick={() => openJira(group.key)}>
          <Icon name="jira" size={10} /><span class="hz-jira-key">{group.key}</span>
        </button>
      {:else}
        <span class="hz-jira-head"><Icon name="jira" size={10} /><span class="hz-jira-key">{group.key}</span></span>
      {/if}
      <ul class="hz-jira-list">
        {@render reviewPulls(scopeId, group.sessions)}
      </ul>
    </li>
  {/each}
  {@render reviewPulls(scopeId, grouped.ungrouped)}
{/snippet}

<!-- One line per pull request (its title and what it waits for; a click opens it in PR Reviews), its sessions below. -->
{#snippet reviewPulls(scopeId: string, sessions: SessionSummary[])}
  {@const grouped = groupReviewSessionsByPull(sessions, store.reviews)}
  {#each grouped.pulls as pull (pull.review.id)}
    {@const status = reviewStatus(pull.review, store.reviewId === pull.review.id ? store.drafts : [])}
    <li class="hz-pull">
      <button type="button" class="hz-pull-head" aria-label={`Open ${pull.review.repo} #${pull.review.number} in PR Reviews`}
        data-tip={`${pull.review.title}\n${pull.review.repo} #${pull.review.number} · ${status.text}\nClick to open its diff and findings in PR Reviews`} onclick={() => store.openReview(pull.review.id)}>
        <Icon name="git-pull-request" size={11} /><span class="hz-pull-title">#{pull.review.number} {plainTitle(pull.review.title)}</span>
        <span class={`hz-pull-state ${status.tone}`}>{status.text}</span>
      </button>
      <ul class="hz-jira-list">
        {#each pull.sessions as session (session.id)}
          {@render sessionRow(scopeId, session)}
        {/each}
      </ul>
    </li>
  {/each}
  {#each grouped.other as session (session.id)}
    {@render sessionRow(scopeId, session)}
  {/each}
{/snippet}

<!-- A session of a feature's group as the legacy tool's session card: status dot, stage tag, cost, name, what it does now, age. -->
{#snippet sessionCard(scopeId: string, session: SessionSummary, info: RailRowInfo, archived = false, landing = false)}
  {@const active = landing || (!archived && (session.sharedId ? sharedView.activeId === session.sharedId : store.scopeId === (session.scopeId || scopeId) && store.sessionId === session.id))}
  {@const shown = info.title ?? (session.title || 'Untitled session')}
  {@const dot = archived ? '' : info.dot ?? ''}
  {@const tag = info.tag}
  {@const stage = session.openspec?.stage}
  {@const renamable = !archived && !stage && !leadRole(session) && !session.sharedId}
  {@const quiet = !!info.compact && !archived && dot !== 'needs' && dot !== 'failed'}
  <li class="hz-card-item" data-pick-id={!archived && !landing && !session.sharedId ? session.id : undefined} data-pick-scope={scopeId}>
    <div class="ws-card hz-card" class:unread={!archived && sessionUnread(session)} class:selected={active} class:needs={dot === 'needs'} class:compact={!!info.compact && !archived}
      class:no-stage={!tag} class:dim={archived} class:menu-open={menu?.id === session.id && menu.kind !== 'scope'}
      role="button" tabindex="0" aria-label={stage ? shownTitle(session.scopeId, session) : undefined} aria-current={active ? 'true' : undefined}
      title={hoverTitle(session, shown, tag ? `OpenSpec stage: ${tag.text}` : '', archived ? 'Archived' : info.line?.text ?? '')}
      onclick={(event) => { if (!archived && !landing && !session.sharedId && isPickClick(event)) pickRow(scopeId, session.id, event); else void openSession(scopeId, session); }}
      onkeydown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
          event.preventDefault();
          void openSession(scopeId, session);
        }
      }}>
      <span class="hz-sess-mark">
        {#if openingId === session.id}<Spinner size={10} />{:else if session.sharedId}<Icon name="plug" size={11} />{:else}<StateMark state={dot} check={false} unread={dot === 'done' && sessionUnread(session)} seed={session.id} approval={awaitsApproval(session)} title={dot === 'needs' ? waitingText(session) : undefined} />{/if}
      </span>
      <div class="ws-card-body">
        <div class="ws-card-head">
          {#if tag || info.cost || (!archived && subagentActivity.has(session.id)) || (session.queued ?? 0) > 0}
            <div class="ws-card-meta">
              {#if tag}
                <span class={`ws-stage-tag ${tag.className ?? ''}`} title={`OpenSpec stage: ${tag.text}`}>{#if tag.icon}<Icon name={tag.icon} size={10} stroke={2} />{/if}{tag.text}</span>
              {/if}
              {#if info.cost}<span class="ws-credits" title="What this session has cost so far">{info.cost}</span>{/if}
              {#if !archived}<SubagentMark activity={subagentActivity.get(session.id)} />{/if}
              <QueuedMark count={session.queued ?? 0} />
            </div>
          {/if}
          {#if !stage && renamingSession === session.id}
            <input class="ws-card-rename" value={renameSessionText} maxlength="120" aria-label="Session name"
              use:focusOnMount
              onclick={(event) => event.stopPropagation()}
              oninput={(event) => (renameSessionText = event.currentTarget.value)}
              onblur={() => void finishSessionRename(session, shown)}
              onkeydown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter') event.currentTarget.blur();
                if (event.key === 'Escape') cancelSessionRename(shown);
              }} />
          {:else if !stage}
            <span class="ws-card-title" title={renamable ? 'Double-click to rename' : undefined} role="presentation"
              ondblclick={(event) => { event.stopPropagation(); if (renamable) startSessionRename(session, shown); }}>
              {#if session.emoji}<span aria-hidden="true">{session.emoji} </span>{/if}{shown}
            </span>
            {#if session.sharedId}<span class="hz-shared-tag" data-tip={`Moved to ${sharedConnection.url || 'the shared server'}`}><Icon name="plug" size={9} /><span>Shared</span></span>{/if}
          {/if}
        </div>
        {#if archived}
          <div class="ws-card-sub">archived {fmtTime(session.archivedAt)}</div>
        {:else if info.line && !quiet}
          <div class={`ws-card-sub ${info.line.tone}`}>{info.line.text}</div>
        {/if}
      </div>
      <div class="ws-card-right" onclick={(event) => event.stopPropagation()} role="presentation">
        {#if archived}
          <Button class="hz-restore" title="Bring this session back to the list and open it" onclick={() => void sessionAction(session, 'restore')}>Restore</Button>
        {:else}
          <span class="hz-swap">
            {#if !archived && sessionUnread(session)}<span class="hz-new-tag" title="New answer you have not read">new</span>{/if}
            <div class="ws-card-actions">
              {#if renamable}<IconButton bare action="edit" size="sm" label="Rename this session" onclick={() => startSessionRename(session, shown)} />{/if}
              {@render sessionMenu(session, 'session', stage || session.sharedId ? null : shown)}
            </div>
          </span>
        {/if}
      </div>
    </div>
  </li>
{/snippet}

{#snippet changeGroupMeta(scope: Scope, group: RailGroup, jira: ChangeLink | null)}
  <div class="hz-change-meta">
    <!-- The card itself is the open target (clicking this line opens the Change Master and expands the change);
         no chevron and no separate head control here. -->
    <span class="hz-change-main" data-tip={`${group.title ?? group.label}\nClick to open the Change Master and show this change's sessions`}>
      <span class="hz-group-label">{group.label}</span>
      {#if group.changeArchived}<span class="hz-arch-pill">archived</span>{/if}
      {#if group.hint && !group.changeArchived}<span class="hz-group-hint">{group.hint}</span>{/if}
    </span>
    {#if group.key !== OTHER_GROUP}
      {#if jira}
        <button type="button" class="hz-group-jira" aria-label={jira.label} data-tip-immediate data-tip={jira.title}
          onclick={(event) => { event.stopPropagation(); void openExternal(jira.url); }}
          onkeydown={(event) => event.stopPropagation()}>
          <Icon name={jira.icon} size={12} />
        </button>
      {/if}
      <!-- A plain session of this change, with no stage: not a stage start (those the runner makes) and not a new
           change. The rail's narrow-rail rule keeps it: it is the only way to do this. -->
      <button type="button" class="hz-group-new" aria-label={`New session for ${group.key}`}
        data-tip={`New session for ${group.key}: an ordinary session tagged with this change, no stage`}
        onclick={(event) => { event.stopPropagation(); startInChange(scope.id, group.key); }}
        onkeydown={(event) => event.stopPropagation()}>
        <Icon name="plus" size={12} stroke={2} />
      </button>
    {/if}
  </div>
{/snippet}

{#snippet plainGroupHead(scope: Scope, group: RailGroup, groupOpen: boolean, jira: ChangeLink | null)}
  <div class="hz-group-head-row">
    <button type="button" class="hz-group-head" aria-expanded={groupOpen}
      data-tip={group.key === OTHER_GROUP ? group.title ?? group.label : `${group.title ?? group.label}\nClick to show this change in the OpenSpec panel`}
      onclick={() => pickGroup(scope.id, group)}>
      <Icon name={groupOpen ? 'chevron-down' : 'chevron-right'} size={10} />
      <span class="hz-group-label">{group.label}</span>
      {#if group.changeArchived}<span class="hz-arch-pill">archived</span>{/if}
      {#if group.hint && !group.changeArchived}<span class="hz-group-hint">{group.hint}</span>{/if}
      {#if !groupOpen && group.state}<StateMark state={group.state.state} approval={group.state.approval} title={group.state.title} check={false} />{/if}
      {#if !groupOpen && group.sessions.length > 0}
        {@const n = countUnread(group.sessions, store.seenSessions(scope.id))}
        {#if n > 0}<span class="hz-unread-badge" data-tip={`${n} finished session${n === 1 ? '' : 's'} you have not read`}>{n} new</span>{/if}
        <span class="hz-sess-count">{group.sessions.length}</span>
      {/if}
    </button>
    {#if group.key !== OTHER_GROUP}
      {#if jira}
        <button type="button" class="hz-group-jira" aria-label={jira.label} data-tip-immediate data-tip={jira.title}
          onclick={(event) => { event.stopPropagation(); void openExternal(jira.url); }}>
          <Icon name={jira.icon} size={12} />
        </button>
      {/if}
      <button type="button" class="hz-group-new" aria-label={`New session for ${group.key}`}
        data-tip={`New session for ${group.key}: an ordinary session tagged with this change, no stage`}
        onclick={(event) => { event.stopPropagation(); startInChange(scope.id, group.key); }}>
        <Icon name="plus" size={12} stroke={2} />
      </button>
    {/if}
  </div>
{/snippet}

<div class="ws-top hz-scopes">
  <!-- The fixed top of the rail: the title and what you add with, the one session that belongs to no workspace, and the
       search. A line under it separates it from the list, which is the only part that scrolls. -->
  <header class="hz-rail-head">
    <div class="ws-sessions-head hz-ws-head">
      <!-- The title and the arrow both collapse the panel (the same toggle as every side panel). -->
      <h3 class="ws-sessions-title hz-ws-title">
        {#if onCollapse}<CollapseToggle variant="title" side="left" collapsed={false} label="repos and folders panel" title="Workspaces" onToggle={() => onCollapse?.()} />{:else}Workspaces{/if}
        {#if workspaceCount > 0}<span class="hz-ws-count">{workspaceCount}</span>{/if}
      </h3>
      <!-- One + for everything you can add, so the head stays quiet. The collapse toggle follows after a wider gap, so it reads as the panel's own control. -->
      <span class="hz-head-actions">
        <MenuButton icon="plus" label="Add a workspace or a session" class="hz-head-btn">
          <MenuItem disabled={newBusy} onclick={() => void newTopLevel()}>
            <Icon name="message-square-plus" size={14} />
            <span class="hz-add-text"><span class="hz-add-title">Session with no workspace</span><span class="hz-add-hint">Runs in the app's own folder, shown under No workspace.</span></span>
          </MenuItem>
          <MenuItem onclick={() => (adding = true)}>
            <Icon name="folder-plus" size={14} />
            <span class="hz-add-text"><span class="hz-add-title">Workspace</span><span class="hz-add-hint">One repo or folder, with its own sessions.</span></span>
          </MenuItem>
          <MenuItem onclick={() => (multiRepoDialog = { group: null })}>
            <Icon name="layers" size={14} />
            <span class="hz-add-text"><span class="hz-add-title">Multi-repo workspace</span><span class="hz-add-hint">Several repos whose sessions know about each other.</span></span>
          </MenuItem>
          {#if importer?.isInstalled()}
            <MenuItem onclick={() => void importer?.show()}>
              <Icon name="copilot" size={14} />
              <span class="hz-add-text"><span class="hz-add-title">Import from Copilot</span><span class="hz-add-hint">Bring in the workspaces of the Copilot app.</span></span>
            </MenuItem>
          {/if}
        </MenuButton>
        <CopilotAppImport bind:this={importer} />
        {#if onCollapse}
          <CollapseToggle side="left" collapsed={false} label="repos and folders panel" onToggle={() => onCollapse?.()} />
        {/if}
      </span>
    </div>

    {#if workspaceCount > 3}
      <SearchField bind:value={query} noun="workspaces and sessions" />
    {/if}
  </header>

  {#if adding}
    <RepoPicker
      submitLabel="Add"
      multi
      isAdded={(item) => !!store.app?.scopes.some((scope) => scope.kind === 'repo' && !scope.background && scope.host?.toLowerCase() === item.host.toLowerCase() && scope.repo?.toLowerCase() === item.repo.toLowerCase())}
      onCancel={() => (adding = false)}
      onAdd={async (target) => { await store.addScope(target); }} />
  {/if}
  {#if multiRepoDialog}
    <MultiRepoDialog group={multiRepoDialog.group} onClose={() => (multiRepoDialog = null)} />
  {/if}
  {#if instructionsFor}
    <MultiRepoInstructions group={instructionsFor} onClose={() => (instructionsFor = null)} />
  {/if}

  {#if store.stateRetrying}
    <!-- The state read came back without the workspaces (or did not come back): say so instead of "Nothing added yet". -->
    <div class="hz-rail-reconnect">
      <span class="ws-faint small">Reconnecting to the engine…</span>
      <Button size="sm" title="Ask the engine for your repos and folders again" onclick={() => void store.retryState()}>Retry</Button>
    </div>
  {:else if workspaceCount === 0 && !adding}
    <EmptyState line>Nothing added yet. Add a repo or a folder with <strong>Add</strong>, or start a session that belongs to no workspace with <strong>New session</strong>.</EmptyState>
  {/if}

  <ul class="hz-scope-list">
    {#each scopes as scope (scope.id)}
      {@const totals = rowTotals(scope)}
      {@const status = totals}
      {@const summary = summaryMark(totals)}
      {@const spend = totals.spend}
      {@const busyRow = busyId === scope.id}
      {@const all = sessionsByScope.get(scope.id) ?? []}
      {@const sessions = query.trim() ? all.filter((session) => matches(session.title)) : all}
      {@const index = store.sessionIndex}
      {@const workspaceMaster = index.workspaceMaster(scope.id)}
      {@const underWorkspaceMaster = new Set(workspaceMaster ? index.launched(workspaceMaster).map((session) => session.id) : [])}
      <!-- A session the Workspace Master launched is drawn once, in its launched block: not again in a
           change's group or in "Other". -->
      {@const groups = railGroups(scope, sessions.filter((session) => !underWorkspaceMaster.has(session.id)))}
      {@const inGroups = new Set((groups ?? []).filter(groupShown).flatMap((group) => (group.archived ?? []).map((session) => session.id)))}
      <!-- A search that matches only an archived session of a change still has something to show: that change's group. -->
      {@const archivedInGroups = (groups ?? []).filter(groupShown).reduce((total, group) => total + groupArchived(group).length, 0)}
      {@const archivedAll = (archivedByScope.get(scope.id) ?? []).filter((session) => !inGroups.has(session.id))}
      {@const archived = query.trim() ? archivedAll.filter((session) => matches(session.title)) : archivedAll}
      {@const allReviews = reviewsByScope.get(scope.id) ?? []}
      {@const reviews = query.trim() ? allReviews.filter((session) => matches(session.title)) : allReviews}
      {@const showSessions = isOpen(scope)}
      {@const groupsKeepEmpty = !query.trim() && !!groups?.some((group) => group.keepEmpty)}
      <!-- The session being composed has no engine session yet; its row stands where the real one will be. -->
      {@const draftHere = draftPlace(store, scope.id, (groups ?? []).map((group) => group.key), OTHER_GROUP)}
      <li class="hz-scope-node" class:dragging={dragId === scope.id} class:hz-member={!!scope.group}>
        <div class="hz-scope-row" class:on={scope.id === store.scopeId}
          role="group" title={rowNews(status, countUnread(sessions, store.seenSessions(scope.id)), showSessions)}
          aria-label={groupNews(scope.label, status, countUnread(sessions, store.seenSessions(scope.id)), showSessions)}
          draggable={renaming !== scope.id}
          onclick={(event) => {
            if (renaming === scope.id) return;
            const hit = (event.target as HTMLElement).closest('button, input');
            if (hit) return;
            clickScope(scope);
          }}
          class:drop-before={dropAt?.id === scope.id && dropAt.side === 'before'}
          class:drop-after={dropAt?.id === scope.id && dropAt.side === 'after'}
          ondragstart={(event) => { dragId = scope.id; event.dataTransfer?.setData('text/plain', scope.id); }}
          ondragover={(event) => {
            if (!dragId) { event.preventDefault(); return; }
            const side = dropSide(event, event.currentTarget);
            const plan = scopeDrop(store.app?.scopes ?? [], dragId, { id: scope.id, side }, scopes.map((row) => row.id));
            // No drop here: no line and no drop cursor.
            if (!plan) { dropPlan = null; return; }
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
            if (dropPlan?.line.id !== plan.line.id || dropPlan.line.side !== plan.line.side) dropPlan = plan;
          }}
          ondragleave={(event) => {
            // Moving onto a child must not clear the line; the next row's dragover sets it.
            const next = event.relatedTarget as Node | null;
            if (dropPlan && !(next && event.currentTarget.contains(next))) dropPlan = null;
          }}
          ondrop={(event) => { event.preventDefault(); if (dropPlan) void drop(dropPlan); else endDrag(); }}
          ondragend={() => endDrag()}>
          <button type="button" class="hz-scope-caret" aria-expanded={showSessions} aria-label={`${showSessions ? 'Hide' : 'Show'} sessions in ${scope.label}`}
            onclick={() => toggleOpen(scope)}>
            <Icon name={showSessions ? 'chevron-down' : 'chevron-right'} size={12} />
          </button>
          {#if renaming === scope.id}
            <span class="hz-scope hz-scope-edit">
              <input class="hz-scope-input" type="text" value={renameText} maxlength="80" aria-label={`Name of ${scope.label}`}
                use:focusOnMount disabled={busyRow}
                oninput={(event) => (renameText = event.currentTarget.value)}
                onkeydown={(event) => {
                  if (event.key === 'Enter') { event.preventDefault(); void finishRename(scope.id); }
                  if (event.key === 'Escape' && !busyRow) { renaming = null; }
                }} />
              <button type="button" class="hz-rename-action" aria-label={`Cancel renaming ${scope.label}`} title="Cancel rename"
                disabled={busyRow} onclick={() => (renaming = null)}>
                <Icon name="x" size={14} />
              </button>
              <button type="button" class="hz-rename-action" aria-label={`Confirm renaming ${scope.label}`} title="Confirm rename"
                disabled={busyRow || !renameText.trim()} onclick={() => void finishRename(scope.id)}>
                {#if busyRow}<Spinner size={12} />{:else}<Icon name="check" size={14} />{/if}
              </button>
            </span>
          {:else}
            <button type="button" class="hz-scope" class:active={scope.id === store.scopeId}
              title={scope.kind === 'repo' ? `${scope.host}/${scope.repo}` : scope.path}
              aria-expanded={showSessions}
              onclick={() => clickScope(scope)}>
              <span class="hz-scope-icon" aria-hidden="true">
                {#if busyRow}<Spinner size={12} />{:else}<Icon name={scope.members ? 'layers' : scope.kind === 'repo' ? 'git-branch' : showSessions ? 'folder-open' : 'folder'} size={14} />{/if}
              </span>
              <span class="hz-scope-text">
                <span class="hz-scope-name">{scope.label}</span>
                {#if scope.openspec}<OpenSpecTag info={scope.openspec} quiet />{/if}
              </span>
              {#if spend > 0}
                <span class="hz-scope-cost" title={`Estimated spend of this workspace: every session it ran, archived ones included`}>{fmtUsdCents(spend)}</span>
              {/if}
              {#if !showSessions && countUnread(sessions, store.seenSessions(scope.id)) > 0}
                {@const n = countUnread(sessions, store.seenSessions(scope.id))}
                <span class="hz-unread-badge" title={`${n} finished session${n === 1 ? '' : 's'} you have not read`}>{n} new</span>
              {/if}
              <!-- A folded workspace carries its sessions' news; an open one shows it on the rows themselves. -->
              {#if !showSessions}<span class="hz-scope-marks">
                {#if summary}<StateMark state={summary.state} approval={summary.approval} title={summary.title} />{/if}
                {#if status.agents > 0}<span class="ws-sa-badge" title={`${status.agents} sub-agent${status.agents === 1 ? '' : 's'} working`}><Icon name="git-fork" size={11} /> {status.agents}</span>{/if}
              </span>{/if}
            </button>
          {/if}
          <span class="ws-head-menu hz-scope-menu">
            {#if scope.openspec}
              <!-- On an OpenSpec workspace the + offers the two things one can start here: a session, or a change (ADR-0082:
                   the top bar has no New change button). Anywhere else it starts a session directly. -->
              {@const newOpen = menu?.kind === 'new' && menu.id === scope.id}
              <button type="button" class="hz-scope-new" aria-label={`New in ${scope.label}: a session or an OpenSpec change`} data-tip-immediate data-tip={`New session or OpenSpec change in ${scope.label}`}
                aria-haspopup="menu" aria-expanded={newOpen}
                onclick={(event) => { event.stopPropagation(); toggleMenu('new', scope.id); }}>
                <Icon name="plus" size={14} stroke={2} />
              </button>
              {#if newOpen}
                <Menu lift preferDown>
                  <MenuItem onclick={() => { menu = null; startIn(scope.id); }}>
                    <Icon name="message-square-plus" size={14} />New session
                  </MenuItem>
                  <MenuItem onclick={() => { menu = null; newChange.open(scope.id); }}>
                    <Icon name="plus" size={14} />New change
                  </MenuItem>
                </Menu>
              {/if}
            {:else}
              <button type="button" class="hz-scope-new" aria-label={`New session in ${scope.label}`} title={`New session in ${scope.label}`}
                onclick={(event) => { event.stopPropagation(); startIn(scope.id); }}>
                <Icon name="plus" size={14} stroke={2} />
              </button>
            {/if}
            <button type="button" class="hz-scope-more" aria-label={`Actions for ${scope.label}`} title="More actions"
              aria-expanded={menu?.kind === 'scope' && menu.id === scope.id}
              onclick={() => toggleMenu('scope', scope.id)}>
              <Icon name="more" size={15} stroke={2} />
            </button>
            {#if menu?.kind === 'scope' && menu.id === scope.id}
              <Menu lift>
                <MenuItem onclick={() => startIn(scope.id)}>
                  <Icon name="message-square-plus" size={14} />New session
                </MenuItem>
                <MenuItem disabled={sessions.length + reviews.length === 0} onclick={() => startSelecting(scope.id)}>
                  <Icon name="list-checks" size={14} />Select sessions…
                </MenuItem>
                <MenuItem action="open-explorer" onclick={() => { menu = null; void store.openIn('folder'); }}>
                  Open in {isMac ? 'Finder' : 'Explorer'}
                </MenuItem>
                <MenuItem action="open-vscode" onclick={() => { menu = null; void store.openIn('vscode'); }}>
                  Open in VS Code
                </MenuItem>
                <MenuItem action="edit" onclick={() => startRename(scope.id, scope.label)}>
                  Rename…
                </MenuItem>
                {#if scope.members}
                  <MenuItem onclick={() => { menu = null; multiRepoDialog = { group: scope }; }}>
                    <Icon name="layers" size={14} />Repos…
                  </MenuItem>
                  <MenuItem onclick={() => { menu = null; instructionsFor = scope; }}>
                    <Icon name="file-text" size={14} />Instructions…
                  </MenuItem>
                {/if}
                {#if scope.group}
                  {@const group = store.app?.scopes.find((item) => item.id === scope.group)}
                  {#if group}
                    <MenuItem onclick={() => leaveGroup(group, scope)}>
                      <Icon name="x" size={14} />Remove from {group.label}
                    </MenuItem>
                  {/if}
                {/if}
                <MenuItem action="remove" onclick={() => remove(scope.id, scope.label)}>
                  Remove workspace…
                </MenuItem>
              </Menu>
            {/if}
          </span>
        </div>

        {#if showSessions && !scope.members}
          <div class="hz-lead">
            <LeadCard {scope} rowMenu={sessionMenuFor} selecting={selectingFor === scope.id} selectedIds={selected}
              onPick={(id, event) => pickRow(scope.id, id, event)} onToggleSelected={(id, event) => pickRow(scope.id, id, event)} />
          </div>
        {/if}

        {#if showSessions && (sessions.length + reviews.length + archived.length + archivedInGroups > 0 || groupsKeepEmpty || draftHere)}
          <ul class="hz-sess-list" aria-label={`Sessions in ${scope.label}`}>
            {#if draftHere && draftHere.group === null}{@render draftRow(scope.id)}{/if}
            {#if groups}
              {#each groups as group (group.key)}
                {#if groupShown(group) || draftHere?.group === group.key}
                  {@const groupKey = `${scope.id}\n${group.key}`}
                  {@const Lead = group.lead}
                  {@const describe = selectingFor === scope.id ? undefined : group.describe}
                  {@const groupRows = group.sessions}
                  {@const isChange = group.key !== OTHER_GROUP}
                  <!-- A change card never folds: its sessions always show; only Other (and a change with no card) folds. -->
                  {@const groupOpen = isChange && !!Lead ? true : !groupClosed[groupKey]}
                  {@const changeArchived = !!group.changeArchived}
                  <!-- A change named after its Jira issue gets a link to it beside the group's + button (not "Other"). -->
                  {@const jira = group.key !== OTHER_GROUP ? changeJiraLink(group.key, store.app?.settings.jiraBaseUrl ?? null) : null}
                  <!-- The thread from the Change Master's badge down to its sessions is drawn only when there is one to reach. -->
                  <li class="hz-group" class:hz-change-card={isChange} class:hz-threaded={isChange && !!Lead && (groupRows.length > 0 || draftHere?.group === group.key)}>
                    {#if Lead}
                      <!-- The Change Master card is the whole change header: its banner also carries the change's own
                           meta row (collapse/name/status, Jira, + new session), with no separate head row below it. -->
                      <div class="hz-group-banner">
                        <Lead {scope} {group} rowMenu={sessionMenuFor} selecting={selectingFor === scope.id} selectedIds={selected}
                          onActivate={() => openChangeCard(scope.id, group)} onPick={(id, event) => pickRow(scope.id, id, event)} onToggleSelected={(id, event) => pickRow(scope.id, id, event)}>
                          {#snippet changeMeta()}
                            {@render changeGroupMeta(scope, group, jira)}
                          {/snippet}
                        </Lead>
                      </div>
                    {:else}
                      {@render plainGroupHead(scope, group, groupOpen, jira)}
                    {/if}
                    {#if isChange && group.stages && group.stages.length > 0}
                      <!-- The change's stage ribbon: Propose, Apply, Sync, Archive, from its real stage state. -->
                      <div class="hz-ribbon" role="img" aria-label={`Stages: ${ribbonLabel(group.stages)}`}>
                        {#each group.stages as segment (segment.name)}
                          <span class={`hz-rib-seg ${segment.state} ${stageClass(segment.name)}`} data-tip={`${segment.name}: ${segment.state === 'done' ? 'done' : segment.state === 'current' ? 'in progress' : 'not started'}`}>
                            <span class="hz-rib-track"><span class="hz-rib-fill"></span></span>
                            <span class="hz-rib-label">{segment.name}</span>
                          </span>
                        {/each}
                      </div>
                    {/if}
                    {#if groupOpen}
                      <ul class="hz-group-list" class:hz-cards={!!describe} class:hz-tiles={isChange} aria-label={`Sessions of ${group.label}`}>
                        <!-- The draft sits with the sessions, where its final row will be. -->
                        {#if draftHere?.group === group.key}{@render draftRow(scope.id, describe)}{/if}
                        <!-- Inside a change every session sits at one indentation, in the group's order: no row is nested
                             under the session that launched it. -->
                        {#each groupRows as item (item.id)}
                          {#if describe}
                            {@render sessionCard(scope.id, item, describe(item))}
                          {:else}
                            {@render sessionRow(scope.id, item, false, false, null, false, isChange)}
                          {/if}
                        {/each}
                        <!-- Its archived sessions sit at the bottom of their own change, not in a block below every group. -->
                        {@render archivedOfGroup(scope, group)}
                      </ul>
                    {/if}
                  </li>
                {/if}
              {/each}
            {:else}
              <!-- A row and the ones it launched are one block: dragging moves them together (see railBlocks). -->
              {@const blocks = railBlocks(nestLaunched(sessions.filter((session) => !underWorkspaceMaster.has(session.id))))}
              {#each blocks as block (block.rootId)}
                {#each block.rows as row (row.session.id)}
                  {@render sessionRow(scope.id, row.session, false, row.nested, rowDrag(scope.id, blocks, block, row))}
                {/each}
              {/each}
            {/if}
            {#if reviews.length > 0}
              {@const reviewSummary = railSummaryState(reviews)}
              <li class="hz-sess-archived">
                <button type="button" class="hz-archived-toggle" aria-expanded={reviewsShown(scope.id) || !!query.trim()}
                  onclick={() => toggleReviews(scope.id, !reviewsShown(scope.id))}>
                  <Icon name={reviewsShown(scope.id) || query.trim() ? 'chevron-down' : 'chevron-right'} size={11} />
                  <span>PR reviews</span>
                  {#if reviewSummary && !(reviewsShown(scope.id) || query.trim())}<StateMark state={reviewSummary.state} approval={reviewSummary.approval} title={reviewSummary.title} check={false} />{/if}
                  <span class="hz-sess-count">{reviews.length}</span>
                </button>
              </li>
              {#if reviewsShown(scope.id) || query.trim()}
                {@render reviewRows(scope.id, reviews)}
              {/if}
            {/if}
            {#if archived.length > 0}
              <li class="hz-sess-archived">
                <button type="button" class="hz-archived-toggle" aria-expanded={!!archivedOpen[scope.id]}
                  onclick={() => (archivedOpen = { ...archivedOpen, [scope.id]: !archivedOpen[scope.id] })}>
                  <Icon name={archivedOpen[scope.id] ? 'chevron-down' : 'chevron-right'} size={11} />
                  <span>Archived</span>
                  <span class="hz-sess-count">{archived.length}</span>
                </button>
                <button type="button" class="hz-archived-clear" disabled={bulkBusy === scope.id}
                  aria-label={`Delete all ${archivedAll.length} archived session${archivedAll.length === 1 ? '' : 's'} in ${scope.label}`}
                  title={`Delete all archived sessions in ${scope.label}`}
                  onclick={() => void deleteArchived(scope, archivedAll)}>
                  {#if bulkBusy === scope.id}<Spinner size={10} />{:else}<Icon name="trash" size={11} />{/if}
                </button>
              </li>
              {#if archivedOpen[scope.id]}
                {#each archived as session (session.id)}
                  {@render sessionRow(scope.id, session, true)}
                {/each}
              {/if}
            {/if}
          </ul>
        {/if}

        {#if selectingFor === scope.id}
          <!-- Every row the scope lists: its own sessions and its PR reviews. A review row selects like any other. -->
          {@const selectable = [...sessions, ...reviews]}
          <div class="hz-bulk" role="group" aria-label={`Archive or delete sessions in ${scope.label}`}>
            {@render bulkCount(selectable)}
            <button type="button" class="hz-bulk-link" onclick={() => selectAllSessions(scope.id, selectable)}>
              {selected.length === selectable.length && selectable.length > 0 ? 'None' : 'All'}
            </button>
            <button type="button" class="hz-bulk-archive" data-tip="Archive" aria-label="Archive" disabled={selected.length === 0 || bulkBusy === scope.id}
              onclick={() => void archiveSelected(scope, selectable)}>
              <Icon name="archive" size={11} /><span class="hz-bulk-label">Archive</span>
            </button>
            <button type="button" class="hz-bulk-delete" data-tip="Delete" aria-label="Delete" disabled={selected.length === 0 || bulkBusy === scope.id}
              onclick={() => void deleteSelected(scope, selectable)}>
              {#if bulkBusy === scope.id}<Spinner size={10} />{:else}<Icon name="trash" size={11} />{/if}<span class="hz-bulk-label">Delete</span>
            </button>
            <button type="button" class="hz-bulk-cancel" data-tip="Cancel" aria-label="Cancel" onclick={stopSelecting}><span class="hz-bulk-label">Cancel</span><Icon name="x" size={12} class="hz-bulk-icon" /></button>
          </div>
        {/if}
      </li>
    {/each}

    <!-- With no session of its own yet, "No workspace" is one quiet row at the bottom of the list, where its section
         opens up once the session exists: the way to start one is always there. -->
    {#if showNewNoWorkspace}
      <li class="hz-none-add">
        <button type="button" class="hz-none-add-btn" aria-label="New session with no workspace"
          data-tip-immediate data-tip="New session with no workspace: runs in the app's own folder and shows under No workspace"
          disabled={newBusy} onclick={(event) => { event.stopPropagation(); stopSelecting(); void newTopLevel(); }}>
          {#if newBusy}<Spinner size={12} />{:else}<Icon name="plus" size={14} stroke={2} />{/if}
          <span class="hz-none-add-label">New session</span>
        </button>
      </li>
    {/if}

    <!-- The sessions that belong to no repo or folder: a section of their own, never a workspace row with a
         lead, a change picker, totals or a drag handle. -->
    {#if internalScope && showNoWorkspace}
      {@const id = internalScope.id}
      {@const headSummary = railSummaryState(noWorkspace.live)}
      <li class="hz-none" class:on={store.scopeId === id}>
        <div class="hz-none-head">
          <button type="button" class="hz-scope-caret" aria-expanded={noWorkspaceOpen}
            aria-label={`${noWorkspaceOpen ? 'Hide' : 'Show'} the sessions with no workspace`} onclick={toggleNoWorkspace}>
            <Icon name={noWorkspaceOpen ? 'chevron-down' : 'chevron-right'} size={12} />
          </button>
          <button type="button" class="hz-none-name" aria-expanded={noWorkspaceOpen}
            title="Sessions that belong to no repo or folder: they run in the app's own private folder" onclick={toggleNoWorkspace}>
            <span class="hz-scope-icon" aria-hidden="true"><Icon name="circle-dashed" size={14} /></span>
            <span class="hz-scope-name">No workspace</span>
            {#if headSummary && !noWorkspaceOpen}<StateMark state={headSummary.state} approval={headSummary.approval} title={headSummary.title} />{/if}
            {#if noWorkspace.live.length > 0}<span class="hz-sess-count" title={`${noWorkspace.live.length} session${noWorkspace.live.length === 1 ? '' : 's'}`}>{noWorkspace.live.length}</span>{/if}
          </button>
          <!-- The section's own +, the same slot and glyph as a workspace row's: a new session with no repo or folder, in
               the section itself (not only the header button above the list). -->
          <span class="ws-head-menu hz-scope-menu">
            <button type="button" class="hz-scope-new" aria-label="New session with no workspace" data-tip-immediate data-tip="New session with no workspace"
              disabled={newBusy} onclick={(event) => { event.stopPropagation(); stopSelecting(); void newTopLevel(); }}>
              {#if newBusy}<Spinner size={12} />{:else}<Icon name="plus" size={14} stroke={2} />{/if}
            </button>
          </span>
        </div>
        {#if noWorkspaceOpen}
          <ul class="hz-sess-list hz-none-list" aria-label="Sessions with no workspace">
            {#if store.draft?.scopeId === id}{@render draftRow(id)}{/if}            {#each noWorkspace.live as session (session.id)}
              {@render sessionRow(id, session)}
            {/each}
            {#if noWorkspace.reviews.length > 0}
              {@const reviewSummary = railSummaryState(noWorkspace.reviews)}
              <li class="hz-sess-archived">
                <button type="button" class="hz-archived-toggle" aria-expanded={reviewsShown(id) || !!query.trim()}
                  onclick={() => toggleReviews(id, !reviewsShown(id))}>
                  <Icon name={reviewsShown(id) || query.trim() ? 'chevron-down' : 'chevron-right'} size={11} />
                  <span>PR reviews</span>
                  {#if reviewSummary && !(reviewsShown(id) || query.trim())}<StateMark state={reviewSummary.state} approval={reviewSummary.approval} title={reviewSummary.title} check={false} />{/if}
                  <span class="hz-sess-count">{noWorkspace.reviews.length}</span>
                </button>
              </li>
              {#if reviewsShown(id) || query.trim()}
                {@render reviewRows(id, noWorkspace.reviews)}
              {/if}
            {/if}
            {#if noWorkspace.archived.length > 0}
              <li class="hz-sess-archived">
                <button type="button" class="hz-archived-toggle" aria-expanded={!!archivedOpen[id]}
                  onclick={() => (archivedOpen = { ...archivedOpen, [id]: !archivedOpen[id] })}>
                  <Icon name={archivedOpen[id] ? 'chevron-down' : 'chevron-right'} size={11} />
                  <span>Archived</span>
                  <span class="hz-sess-count">{noWorkspace.archived.length}</span>
                </button>
                <button type="button" class="hz-archived-clear" disabled={bulkBusy === id}
                  aria-label={`Delete all ${noWorkspace.archived.length} archived session${noWorkspace.archived.length === 1 ? '' : 's'} with no workspace`}
                  title="Delete all archived sessions with no workspace"
                  onclick={() => void deleteArchived(internalScope, noWorkspace.archived, id, 'No workspace')}>
                  {#if bulkBusy === id}<Spinner size={10} />{:else}<Icon name="trash" size={11} />{/if}
                </button>
              </li>
              {#if archivedOpen[id]}
                {#each noWorkspace.archived as session (session.id)}
                  {@render sessionRow(id, session, true)}
                {/each}
              {/if}
            {/if}
            {#if noWorkspace.live.length + noWorkspace.reviews.length === 0 && noWorkspace.archived.length === 0 && store.draft?.scopeId !== id}
              <li class="ws-faint small hz-group-empty">No session. Start one with <strong>New session</strong>.</li>
            {/if}
          </ul>
          <!-- The section's rows select like a workspace's, so it needs the same bar: selecting here without Delete
               would strand the user in checkbox mode with no way out but Escape. -->
          {#if selectingFor === id}
            {@const selectable = [...noWorkspace.live, ...noWorkspace.reviews]}
            <div class="hz-bulk" role="group" aria-label="Archive or delete sessions with no workspace">
              {@render bulkCount(selectable)}
              <button type="button" class="hz-bulk-link" onclick={() => selectAllSessions(id, selectable)}>
                {selected.length === selectable.length && selectable.length > 0 ? 'None' : 'All'}
              </button>
              <button type="button" class="hz-bulk-archive" data-tip="Archive" aria-label="Archive" disabled={selected.length === 0 || bulkBusy === id}
                onclick={() => void archiveSelected(internalScope, selectable)}>
                <Icon name="archive" size={11} /><span class="hz-bulk-label">Archive</span>
              </button>
              <button type="button" class="hz-bulk-delete" data-tip="Delete" aria-label="Delete" disabled={selected.length === 0 || bulkBusy === id}
                onclick={() => void deleteSelected(internalScope, selectable)}>
                {#if bulkBusy === id}<Spinner size={10} />{:else}<Icon name="trash" size={11} />{/if}<span class="hz-bulk-label">Delete</span>
              </button>
              <button type="button" class="hz-bulk-cancel" data-tip="Cancel" aria-label="Cancel" onclick={stopSelecting}><span class="hz-bulk-label">Cancel</span><Icon name="x" size={12} class="hz-bulk-icon" /></button>
            </div>
          {/if}
        {/if}
      </li>
    {/if}

    <!-- The shared server's sessions: a section of their own, apart from the repos, folders and No workspace. The
         plug marks them as coming from another machine; they open in the Workspace's main pane. -->
    {#if sharedVisible}
      <li class="hz-none hz-shared" class:on={!!sharedView.activeId}>
        <div class="hz-none-head">
          <button type="button" class="hz-scope-caret" aria-expanded={sharedOpen}
            aria-label={`${sharedOpen ? 'Hide' : 'Show'} the shared server's sessions`} onclick={toggleShared}>
            <Icon name={sharedOpen ? 'chevron-down' : 'chevron-right'} size={12} />
          </button>
          <button type="button" class="hz-none-name" aria-expanded={sharedOpen}
            data-tip={`Sessions on ${sharedConnection.url || 'the shared server'}`} onclick={toggleShared}>
            <span class="hz-scope-icon" aria-hidden="true"><Icon name="plug" size={14} /></span>
            <span class="hz-scope-name">Shared server</span>
            {#if sharedConnection.connecting && !sharedRoster.length}<Spinner size={10} />{/if}
            {#if sharedRoster.length > 0}<span class="hz-sess-count" data-tip={`${sharedRoster.length} shared session${sharedRoster.length === 1 ? '' : 's'}`}>{sharedRoster.length}</span>{/if}
          </button>
        </div>
        {#if sharedOpen}
          <ul class="hz-sess-list hz-none-list" aria-label="Shared server sessions">
            {#if !sharedConnection.ready}
              <li class="ws-faint small hz-group-empty hz-shared-note" role={sharedConnection.error ? 'alert' : undefined}>
                {sharedConnection.error || 'Connecting to the shared server…'}
              </li>
            {:else if !sharedRoster.length}
              <li class="ws-faint small hz-group-empty">No shared sessions yet. Start one with <strong>New session</strong>.</li>
            {/if}
            {#each sharedRoster as session (session.id)}
              {@const working = sharedWorking(session)}
              <li class="hz-sess hz-shared-row" class:on={sharedView.activeId === session.id}>
                <button type="button" class="hz-sess-open" disabled={sharedConnection.running}
                  aria-current={sharedView.activeId === session.id ? 'true' : undefined}
                  data-tip={`${session.title || 'Untitled session'}\n${sharedProviderLabel(session.backend)} · ${sharedConnection.url}`}
                  onclick={() => openShared(session.id)}>
                  <span class="hz-sess-mark">
                    {#if working}<Spinner size={10} />{:else}<Icon name="plug" size={11} />{/if}
                  </span>
                  <span class="hz-sess-body">
                    <span class="hz-sess-line">
                      <span class="hz-sess-name">{session.title || 'Untitled session'}</span>
                      {#if working}<span class="hz-shared-state">Working</span>{/if}
                      <span class="hz-sess-age">{fmtTime(session.updatedAt)}</span>
                    </span>
                    <span class="hz-sess-agent">
                      <Icon name="bot" size={9} /><span>{sharedProviderLabel(session.backend)}</span>
                    </span>
                  </span>
                </button>
                {#if sharedConnection.ready}{@render sharedRowMenu(session, working)}{/if}
              </li>
            {/each}
            <li class="hz-shared-foot">
              <Button size="sm" icon="plus" quiet disabled={!sharedConnection.ready || sharedConnection.running}
                onclick={openSharedCreate}>New session</Button>
              <Button size="sm" quiet icon="settings" onclick={() => store.openSettingsTab('headless')}>Server settings</Button>
            </li>
          </ul>
        {/if}
      </li>
    {/if}
  </ul>
</div>

{#if sharedCreateOpen}
  <Dialog title="New shared session" onclose={() => { sharedCreateOpen = false; }} onsubmit={() => { void createSharedSession(); }} locked={sharedCreating}>
    <Field label="Title"><Input bind:value={sharedTitle} maxlength={100} /></Field>
    <Field label="Provider">
      <Select options={sharedBackends} value={sharedBackend} onchange={(value) => { if (value === 'openrouter' || value === 'deepseek') sharedBackend = value; }} ariaLabel="Provider" />
    </Field>
    {#if sharedError}<p class="shared-error" role="alert">{sharedError}</p>{/if}
    {#snippet footer()}
      <Button onclick={() => { sharedCreateOpen = false; }} disabled={sharedCreating}>Cancel</Button>
      <Button variant="primary" type="submit" busy={sharedCreating}>Start session</Button>
    {/snippet}
  </Dialog>
{/if}

<ClearSessionDialog open={!!clearTarget} title={clearTarget?.title ?? ''}
  historyNote={clearNote} launchedCount={clearLaunched.length} subagentCount={clearSubagents.length}
  onClearView={clearLeadView} onForget={(options) => void forgetLead(options)} onCancel={() => (clearTarget = null)} />

<style>
  /* The sessions that belong to no repo or folder: a dashed, muted block under the workspaces, so it reads as
     something else than a repo or folder row from the first glance. */
  .hz-none { margin-top: 0; padding: 4px 4px 6px; border-top: 1px dashed var(--border-strong); }
  /* The way into "No workspace" before that section exists: the section's own dashed rule over one quiet row in the
     box its header takes, so it reads as that section's entry rather than as another workspace. */
  .hz-none-add { margin-top: 4px; padding-top: 4px; border-top: 1px dashed var(--border-strong); }
  /* One option of the "Add workspace" menu: its name, and one line of what it is. The hint wraps inside a fixed width so
     the menu stays as narrow as the rail it opens from. */
  .hz-add-text { display: flex; flex-direction: column; gap: 1px; width: 214px; max-width: 100%; min-width: 0; padding: 2px 0; }
  .hz-add-hint { color: var(--muted); font-size: var(--type-micro); line-height: 1.3; }
  .hz-none-add-btn { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; padding: 5px 7px; border: 0; background: transparent; color: var(--muted); font: inherit; text-align: left; cursor: pointer; }
  .hz-none-add-btn:hover:not(:disabled), .hz-none-add-btn:focus-visible { color: var(--text); }
  .hz-none-add-btn:disabled { opacity: .6; cursor: default; }
  .hz-none-add-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hz-none-head { display: flex; align-items: stretch; min-width: 0; background: color-mix(in srgb, var(--text-bright) 5%, transparent); }
  .hz-none.on > .hz-none-head { background: color-mix(in srgb, var(--primary) 10%, transparent); }
  /* The shared server's section is a solid block of its own under the workspaces, not a dashed "nothing here
     yet" one: the plug and the solid rule set it apart from the repos, folders and No workspace. */
  .hz-none.hz-shared { border-top-style: solid; margin-top: 2px; }
  .hz-none.hz-shared .hz-none-name .hz-scope-name { font-style: normal; }
  .hz-none.hz-shared .hz-none-name .hz-scope-icon { color: var(--primary); }
  .hz-shared-note { overflow-wrap: anywhere; }
  .hz-shared-state { flex: none; color: var(--running); font-size: var(--type-micro); }
  .hz-shared-tag { flex: none; display: inline-flex; align-items: center; gap: 3px; padding: 0 4px; border: 1px solid var(--border-strong); border-radius: 3px; color: var(--primary); font-size: var(--type-micro); line-height: 15px; }
  /* The shared row's actions live at its end, like a local session's: shown on hover or focus, and always there for touch. */
  .hz-shared-row .hz-sess-body { min-width: 0; }
  .hz-shared-row .hz-sess-more { flex: none; }
  .hz-shared-row:hover .hz-sess-more, .hz-shared-row .hz-sess-more:focus-visible, .hz-shared-row .hz-sess-more[aria-expanded="true"] { width: 22px; opacity: 1; }
  .hz-shared-foot { display: flex; align-items: center; flex-wrap: wrap; gap: 2px; padding: 4px 4px 0 calc(var(--slot, 0px) + 4px); list-style: none; }
  .shared-error { color: var(--error); margin: 6px 0 0; }
  .hz-none-name { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding: 5px 7px; border: 0; background: transparent; color: var(--muted); font: inherit; text-align: left; cursor: pointer; }
  .hz-none-name:hover, .hz-none.on .hz-none-name { color: var(--text); }
  .hz-none-name .hz-scope-name { color: inherit; font-weight: 600; font-style: italic; }
  .hz-none-name .hz-sess-count { margin-left: auto; }

  .hz-rail-reconnect { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 2px 0; }
  .hz-scope-edit { cursor: default; }
  .hz-rename-action { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 26px; padding: 0; border: 0; background: transparent; color: var(--muted); cursor: pointer; }
  .hz-rename-action:hover:not(:disabled), .hz-rename-action:focus-visible { color: var(--primary); background: color-mix(in srgb, var(--text-bright) 10%, transparent); }
  .hz-rename-action:disabled { opacity: .5; cursor: default; }

  /* What the whole workspace has cost, to the cent, so two of them can be compared at a glance. */
  /* The name, then the OpenSpec tag on the same line. The tag is its icon alone (the tooltip says the rest) in a
     narrow rail and while the row shows its cost and actions, so the name keeps the room. */
  .hz-scope-text { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; }
  .hz-scope-text .hz-scope-name { flex: 0 1 auto; }
  .hz-scope-text :global(.hz-os-badge) { padding: 0; border: 0; }
  .hz-scope-row:hover :global(.hz-os-label), .hz-scope-row:focus-within :global(.hz-os-label) { display: none; }
  .hz-scope-cost { display: none; flex: none; color: var(--muted); font: var(--type-micro)/16px var(--mono); white-space: nowrap; }
  /* What it cost shows while the row is pointed at or focused: at rest the list is names, not figures. */
  .hz-scope-row:hover .hz-scope-cost, .hz-scope-row:focus-within .hz-scope-cost { display: inline; }
  /* The row's summary mark and sub-agent badge sit on one line: the marks are flex items, so an 8px state dot is a dot */
  .hz-scope-marks { display: inline-flex; align-items: center; gap: 4px; }

  /* The caret that opens a scope's sessions. It keeps its slot when the scope is
     empty, so every repo/folder icon lines up down the rail. */
  .hz-scope-caret { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; padding: 0; border: 0; background: transparent; color: var(--muted); font: inherit; line-height: 1; cursor: pointer; }
  .hz-scope-caret:hover:not(:disabled) { color: var(--text); }
  /* A scope with nothing under it keeps the slot (so the repo icons line up) but no chevron */
  .hz-scope-caret:disabled { visibility: hidden; }
  .hz-scope-node.dragging { opacity: .45; }
  /* A narrow rail shows the row's essentials — the caret, the folder, the (ellipsised) name, the change tag and the ⋯
     menu, which carries New session — and drops cost, the +, the unread badge and the state marks. Measured: the full row
     needs ~260px and the name starts to be cut below ~210; 215 hides the signals just before that, and the row's tooltip
     still says what they said (see rowNews). The list is the container, so the rail's own width decides, not the window's. */
  .hz-scope-list { container-type: inline-size; container-name: hz-scope; gap: 0; padding: 0; }
  @container hz-scope (max-width: 215px) {
    .hz-scope-row .hz-scope-cost, .hz-scope-new, .hz-unread-badge, .hz-scope-marks { display: none; }
  }
  /* The bulk bar drops its text labels (Archive, Delete, Cancel) before it wraps; each button keeps its tooltip. */
  :global(.hz-bulk-icon) { display: none; }
  @container hz-scope (max-width: 300px) {
    .hz-bulk-label { display: none; }
    :global(.hz-bulk-icon) { display: inline-block; }
    .hz-bulk-archive, .hz-bulk-delete { padding: 2px 6px; }
  }
  /* A workspace is one block: its row, its Workspace Master, its change cards and its session list (PR reviews and
     Archived included), set apart from the next one by a hairline. No tint and no box: the change card is the one
     surface in it. --slot is where every row's leading slot starts (a Master's badge, a stage icon, an emoji): 18px
     wide, centred under the workspace's folder icon, so badges, icons and names each share one column.
     The side padding keeps the row's ⋯ (a sliver until hover) clear of the panel's resize handle. */
  .hz-scope-node, .hz-none { --slot: 23px; }
  .hz-scope-node, .hz-none { --node-slot: var(--slot); }
  .hz-scope-node { padding: 4px 4px 6px; }
  .hz-scope-node + .hz-scope-node { border-top: 1px solid var(--border); }
  /* A repo of a multi-repo workspace sits under it, one step in, with no line between them. */
  .hz-scope-node.hz-member { padding-left: 18px; }
  .hz-scope-node + .hz-scope-node.hz-member { border-top: 0; }
  .hz-scope-row { min-height: 30px; }

  /* Sessions grouped by a feature (OpenSpec: one group per change), each under a quiet header. A change is one card:
     its Change Master banner on top, then the change line, the stage ribbon and its sessions, one line each. */
  .hz-group { list-style: none; margin-top: 3px; }
  /* The card is a Master of the workspace like the Workspace Master above it, so it starts one step in: its own badge
     (--slot, 8px into the card) lands in the column of the Workspace Master's badge (--node-slot), under the folder icon. */
  .hz-group.hz-change-card { --slot: 8px; position: relative; margin: 3px 0 4px calc(var(--node-slot, 23px) - var(--slot)); background: var(--surface); min-width: 0; }
  .hz-group-banner { position: relative; min-width: 0; }
  /* The change's own controls sit inside the Change Master banner's second line (no separate head row). */
  .hz-change-meta { display: flex; align-items: center; gap: 3px; min-width: 0; }
  .hz-change-main { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 4px; min-height: 18px; padding: 0 2px 0 0; color: var(--muted); font: 600 var(--type-micro)/1.3 var(--mono); }
  .hz-change-main .hz-group-label { flex: 0 1 auto; min-width: 0; }
  .hz-change-main .hz-arch-pill { margin-left: 1px; }
  .hz-change-main .hz-group-hint { flex: none; font-weight: 500; color: var(--muted); }
  .hz-arch-pill { flex: none; display: inline-flex; align-items: center; padding: 0 5px; border: 1px solid var(--border-strong); color: var(--muted); font-family: var(--sans); font-size: .78em; font-weight: 500; line-height: 1.5; white-space: nowrap; }
  /* The change's stage ribbon: four equal tracks, done filled, the current one partly amber, the rest grey. */
  .hz-ribbon { position: relative; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 3px; padding: 6px 8px 6px calc(var(--slot) + 23px); }
  .hz-rib-seg { display: grid; gap: 3px; min-width: 0; }
  .hz-rib-track { height: 4px; border-radius: 2px; background: color-mix(in srgb, var(--text) 10%, transparent); overflow: hidden; }
  .hz-rib-fill { display: block; height: 100%; width: 0; background: var(--ok); }
  .hz-rib-seg.done .hz-rib-fill { width: 100%; }
  .hz-rib-seg.current .hz-rib-fill { width: 55%; background: var(--primary); }
  .hz-rib-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--sans); font-size: .68em; font-weight: 600; color: var(--muted); }
  .hz-rib-seg.current .hz-rib-label { color: var(--primary); }
  .hz-group-head, .hz-jira-head { display: flex; align-items: center; gap: 4px; width: 100%; min-width: 0; padding: 3px 4px 2px 0; border: 0; background: transparent; color: var(--muted); font: 600 var(--type-micro)/1.3 var(--mono); text-align: left; cursor: pointer; }
  .hz-group-head { min-height: 26px; padding: 3px 4px 3px 4px; gap: 7px; font: 500 .92em/1.3 var(--sans); }
  .hz-group-head .hz-group-label { color: inherit; }
  .hz-group-head:hover, .hz-jira-link:hover { color: var(--text); }
  /* The Jira key heading of a PR reviews group: quiet at rest, a link to Jira only when a Jira site is configured. */
  .hz-jira-head { padding-left: calc(var(--slot) + 4px); cursor: default; }
  .hz-jira-head.hz-jira-link { cursor: pointer; }
  .hz-jira-key { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hz-jira-group { list-style: none; margin: 2px 0 1px; min-width: 0; }
  .hz-jira-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1px; min-width: 0; }
  /* A pull request in PR reviews: its title, and at the end the one thing it waits for. */
  .hz-pull { list-style: none; min-width: 0; }
  .hz-pull-head { display: flex; align-items: center; gap: 5px; width: 100%; min-width: 0; min-height: 26px; padding: 2px 6px 2px calc(var(--slot) + 4px); border: 0; background: transparent; color: var(--muted); font: inherit; font-size: .84em; text-align: left; cursor: pointer; }
  .hz-pull-head:hover { color: var(--text); background: color-mix(in srgb, var(--text-bright) 4%, transparent); }
  .hz-pull-head > :global(.hl-ico) { flex: none; }
  .hz-pull-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hz-pull-state { flex: none; }
  .hz-pull-state.warn { color: var(--warn); }
  .hz-pull-state.live { color: var(--running); }
  .hz-pull-state.err { color: var(--error-bright); }
  .hz-pull-state.ok { color: var(--ok); }
  .hz-pull > .hz-jira-list { --slot: 41px; }
  .hz-group-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
  .hz-group-hint { flex: none; font-weight: 500; color: var(--muted); }
  .hz-group-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1px; }
  .hz-group-lead { list-style: none; min-width: 0; }
  /* A Master's thread: one thin line in its hue from its badge down to each session of its own, so which session is
     whose reads without boxes or deeper indents. A row with an icon in its slot is a bead on it (the line stops short of
     the icon on both sides); it ends at the last session, before Archived. Faint at rest, full while the card (here) or
     the workspace (LeadCard, the Workspace Master's own thread) is pointed at. */
  .hz-group-list.hz-tiles { padding: 0 0 2px; gap: 0; }
  .hz-threaded { --thread: var(--lead-master); }
  .hz-threaded > .hz-group-banner::after, .hz-threaded > .hz-ribbon::before,
  .hz-threaded > .hz-tiles > .hz-tile::before, .hz-threaded > .hz-tiles > .hz-sess-draft::before {
    content: ''; position: absolute; left: calc(var(--slot) + 8px); top: 0; bottom: 0; width: 1px; pointer-events: none;
    background: var(--thread); opacity: .5; transition: opacity .12s;
  }
  .hz-threaded > .hz-group-banner::after { top: 24px; }
  .hz-threaded > .hz-tiles > .hz-tile::before, .hz-threaded > .hz-tiles > .hz-sess-draft::before {
    background: linear-gradient(to bottom, var(--thread) 0 5px, transparent 5px calc(100% - 5px), var(--thread) calc(100% - 5px));
  }
  .hz-threaded > .hz-tiles > :is(.hz-tile, .hz-sess-draft):not(:has(+ .hz-tile))::before { bottom: auto; height: 5px; background: var(--thread); }
  /* A session with neither icon nor emoji hangs from the line on a short elbow (until the checkbox takes its slot). */
  .hz-threaded > .hz-tiles > .hz-bare:not(:hover, .hz-sess-selecting)::before { background: var(--thread); }
  .hz-threaded > .hz-tiles > .hz-bare:not(:hover, .hz-sess-selecting):not(:has(+ .hz-tile))::before { height: 50%; }
  .hz-threaded > .hz-tiles > .hz-bare:not(:hover, .hz-sess-selecting)::after { content: ''; position: absolute; left: calc(var(--slot) + 9px); top: 50%; width: 8px; height: 1px; background: var(--thread); opacity: .5; transition: opacity .12s; pointer-events: none; }
  .hz-threaded:hover > .hz-tiles > .hz-bare::after { opacity: 1; }
  .hz-threaded:hover > .hz-group-banner::after, .hz-threaded:hover > .hz-ribbon::before,
  .hz-threaded:hover > .hz-tiles > .hz-tile::before, .hz-threaded:hover > .hz-tiles > .hz-sess-draft::before { opacity: 1; }
  @media (prefers-reduced-motion: reduce) {
    .hz-threaded > .hz-group-banner::after, .hz-threaded > .hz-ribbon::before,
    .hz-threaded > .hz-tiles > .hz-tile::before, .hz-threaded > .hz-tiles > .hz-sess-draft::before { transition: none; }
  }
  /* The Workspace Master's card sits right under the workspace row, tucked in left of the session rows below it. */
  .hz-lead { margin: 0; min-width: 0; }
  /* The lead card's ⋯ menu hangs below it: lift the block above the rows that follow. */
  .hz-lead:has(:global(.ws-menu)), .hz-group-lead:has(:global(.ws-menu)) { position: relative; z-index: 25; }
  /* Sessions of an OpenSpec change as the legacy tool's cards (theme/workspace.css has the card itself) */
  .hz-group-list.hz-cards { gap: 4px; padding: 2px 0 4px; }
  .hz-card-item { position: relative; list-style: none; min-width: 0; }
  /* A menu is absolutely positioned inside its row's card, so a later card would paint over it. */
  .hz-card-item:has(:global(.ws-menu)), .hz-sess:has(:global(.ws-menu)) { z-index: 25; }
  .hz-card-item:has(:global(.ws-menu)) .hz-card, .hz-sess:has(:global(.ws-menu)) { position: relative; z-index: 25; }
  .hz-card { min-width: 0; padding: 5px 6px 5px 8px; gap: 6px; }
  /* No outline around a row: the selection and hover are a fill, and only edges against other elements stay drawn. */
  :global(.hz-card), :global(.hz-card:hover), :global(.hz-card.selected), :global(.hz-card.selected.needs) { border-color: transparent; }
  :global(.hz-rail .hz-scope-row), :global(.hz-rail .hz-scope-row.on), :global(.hz-rail .ws-lead) { border-color: transparent; }
  /* The workspace's own row sits on the same tint as everything under it, not on a darker slab of its own. */
  :global(.hz-rail .hz-scope-row:not(.on)) { background: transparent; }
  :global(.hz-rail .hz-scope-row.on) { background: color-mix(in srgb, var(--primary) 10%, transparent); }
  :global(.hz-card:hover:not(.selected)) { background: color-mix(in srgb, var(--text-bright) 6%, transparent); }
  .hz-card.compact { padding-top: 3px; padding-bottom: 3px; }
  .hz-card.dim:not(.selected) { opacity: .8; }
  .hz-card .ws-card-time { white-space: nowrap; }
  /* The age and the ⋯ menu share one cell: the menu is always in the tab order, and shows when the card is hovered,
     open, focused, or has its menu open (workspace.css hides it with display:none, out of reach of the keyboard). */
  /* The time, the actions and the "new" tag share one slot; the tag needs its own column or it lands on the ⋯. */
  .hz-swap { display: grid; grid-template-columns: auto; align-items: center; justify-items: end; }
  .hz-swap > * { grid-area: 1 / 1; }
  .hz-swap > .hz-new-tag { grid-area: 1 / 1; }
  /* At rest the actions take no width, so the title gets the whole row; hovering (or focusing, or opening the menu) gives them
     their room and the title shortens to fit. The buttons stay in the tab order: focusing one expands them. */
  .hz-card .ws-card-actions { display: flex; width: 0; overflow: hidden; opacity: 0; }
  .hz-card:hover .ws-card-actions, .hz-card:focus-within .ws-card-actions, .hz-card.menu-open .ws-card-actions { width: auto; overflow: visible; opacity: 1; }
  .hz-card:hover .hz-new-tag, .hz-card:focus-within .hz-new-tag, .hz-card.menu-open .hz-new-tag { visibility: hidden; }
  .hz-card .hz-sess-menu { align-self: center; }
  .hz-card .hz-sess-more { width: 22px; opacity: 1; }
  .hz-card .ws-card-title { font-size: var(--type-hint); }
  .hz-restore { flex: none; padding: 1px 8px; font-size: var(--type-hint); }
  .hz-group-empty { padding: 2px 4px 4px calc(var(--slot, 0px) + 4px); list-style: none; }

  /* The sessions of a repo/folder: plain one-line rows under it */
  .hz-sess-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; }
  .hz-sess { position: relative; display: flex; align-items: center; gap: 1px; min-width: 0; min-height: 28px; }
  .hz-sess:hover { background: color-mix(in srgb, var(--text-bright) 5%, transparent); }
  .hz-sess.dragging { opacity: .45; }
  /* The line sits in the gap above or below a block (a row and what it launched), like the repos and folders' drop line */
  .hz-sess.drop-before::after, .hz-sess.drop-after::after {
    content: ''; position: absolute; left: 0; right: 0; height: 3px; background: var(--accent); border-radius: 1px; pointer-events: none;
    box-shadow: 0 0 6px color-mix(in srgb, var(--accent) 55%, transparent);
  }
  .hz-sess.drop-before::after { top: -3px; }
  .hz-sess.drop-after::after { bottom: -3px; }
  .hz-sess.on { background: color-mix(in srgb, var(--primary) 12%, transparent); }
  /* Unread: an accent-filled row with a wide bar, a full-contrast bold title and a NEW tag in place of the age. It is
     clearly louder than the selected row (a faint amber tint, 2px bar) and than a working one (just a pulsing dot),
     and it flashes once when it appears. */
  .hz-sess.unread:not(.on) { box-shadow: inset 4px 0 0 var(--accent); background: color-mix(in srgb, var(--accent) 22%, transparent); animation: hz-unread-in 1.6s ease-out 1; }
  .hz-sess.unread .hz-sess-name { color: var(--text-unread); font-weight: 700; }
  .hz-card.unread:not(.selected) { box-shadow: inset 5px 0 0 var(--accent); background: color-mix(in srgb, var(--accent) 22%, transparent); animation: hz-unread-in 1.6s ease-out 1; }
  .hz-card.unread .ws-card-title { color: var(--text-unread); font-weight: 700; }
  .hz-new-tag { flex: none; padding: 0 5px; margin-right: 4px; background: var(--accent); color: #1b1710; font: 700 var(--type-micro)/15px var(--sans); }
  @keyframes hz-unread-in {
    0% { background: color-mix(in srgb, var(--accent) 60%, transparent); }
    100% { background: color-mix(in srgb, var(--accent) 22%, transparent); }
  }
  @media (prefers-reduced-motion: reduce) { .hz-sess.unread, .hz-card.unread { animation: none !important; } }
  .hz-unread-badge { flex: none; padding: 0 5px; border: 1px solid var(--accent); color: var(--accent); font: 600 var(--type-micro)/15px var(--sans); }
  .hz-sess.on .hz-sess-name { color: var(--accent); }
  .hz-sess.dim .hz-sess-name { color: var(--muted); font-weight: 500; }
  .hz-sess-open { flex: 1; min-width: 0; align-self: stretch; display: flex; align-items: center; gap: 5px; padding: 3px 6px 3px var(--slot, 5px); border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .hz-sess-body { flex: 1; min-width: 0; display: grid; }
  .hz-sess-line { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .hz-sess-emoji { flex: none; font-size: var(--type-hint); line-height: 1.3; }
  .hz-sess-glyph { display: inline-flex; color: var(--stage, var(--stage-custom)); }
  .hz-sess-state { flex: none; display: inline-flex; align-items: center; margin-right: 3px; }
  .hz-sess-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-hint); font-weight: 500; line-height: 1.3; }
  /* The agent driving the session, one line under its name: quieter than the title */
  .hz-sess-agent { display: flex; align-items: center; gap: 3px; min-width: 0; color: var(--muted); font-size: var(--type-micro); line-height: 1.3; white-space: nowrap; overflow: hidden; }
  .hz-sess-agent :global(.hl-ico) { flex: none; opacity: .85; }
  /* In the rail a stage is its glyph and caps name in the stage's own ink, never a chip box; an official OpenSpec stage's
     name is the bold one. */
  .hz-sess-stage { flex: 0 1 auto; min-width: 0; padding: 0; border: 0; color: var(--stage, var(--stage-custom)); background: transparent; font: 600 .78em/1.2 var(--sans); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hz-sess-stage.hz-stage-official { font-weight: 800; }
  .hz-sess-stage > :global(.hl-ico) { vertical-align: -1px; margin-right: 3px; color: var(--stage, var(--stage-custom)); }
  /* Which run of the stage it is, when the tag alone does not say (a Runbook's env and repo): quiet, and the part that
     gives way (the tag and the age stay whole) so the row never wraps. */
  .hz-sess-subject { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: .92em; line-height: 1.3; }
  .hz-sess-state + .hz-sess-age { margin-left: 0; }
  .hz-sess-stage ~ .hz-sess-state:not(.hz-sess-subject ~ .hz-sess-state) { margin-left: auto; }
  .hz-sess-line:has(.hz-sess-subject) .hz-sess-stage, .hz-sess-line:has(.hz-sess-subject) .hz-sess-age { flex: none; }
  /* The time since the stage session last did something, where its title would be. */
  .hz-sess-age { flex: 0 1 auto; margin-left: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: .92em; line-height: 1.3; }
  /* A newer run of the same stage replaced it: still listed, struck through, quieter. */
  .hz-sess-stage.superseded, .hz-sess-age.superseded { text-decoration: line-through; opacity: .55; }
  .hz-sess-count { flex: none; color: var(--muted); font: var(--type-micro) var(--mono); line-height: 14px; }
  /* A session launched by an ordinary one sits one step in, on a short elbow from its launcher. */
  .hz-sess-nested { --slot: 41px; }
  .hz-sess-nested::before { content: ''; position: absolute; left: 32px; top: 0; bottom: 50%; width: 8px; border: solid var(--border-strong); border-width: 0 0 1px 1px; pointer-events: none; }
  .hz-sess-time { flex: none; color: var(--faint); font: var(--type-micro) var(--mono); white-space: nowrap; }
  .hz-sess-rename { flex: 1; align-self: center; margin: 0 4px; }
  .hz-sess-menu { flex: none; display: flex; align-items: center; align-self: stretch; }
  /* The pencil and the ⋯ take no width until the row is hovered (or focused, or its menu is open): at rest the title has the
     whole row, and on hover it shortens to make room. They stay in the tab order, and focusing one brings them in. */
  .hz-sess-pencil { flex: none; display: flex; align-self: center; width: 0; overflow: hidden; opacity: 0; }
  .hz-sess:hover .hz-sess-pencil, .hz-sess-pencil:focus-within, .hz-sess.menu-open .hz-sess-pencil { width: auto; overflow: visible; opacity: 1; }
  .hz-sess-more { display: inline-flex; align-items: center; justify-content: center; width: 0; height: 21px; padding: 0; overflow: hidden; border: 0; background: transparent; color: var(--faint); font: inherit; line-height: 1; cursor: pointer; opacity: 0; }
  .hz-sess:hover .hz-sess-more, .hz-sess-more:focus-visible, .hz-sess-more[aria-expanded="true"] { width: 22px; opacity: 1; color: var(--muted); }
  .hz-sess-more:hover, .hz-sess-more[aria-expanded="true"] { color: var(--text); background: color-mix(in srgb, var(--text-bright) 10%, transparent); }
  .hz-sess-mark { flex: none; display: flex; align-items: center; justify-content: center; width: 18px; height: 18px; }
  .hz-sess-archived { display: flex; align-items: center; gap: 2px; min-height: 26px; }
  /* A change group's +: the row's own control, so a group header carries its actions on one line. It stays at every
     rail width: it is the only way to start a plain session of that change. */
  .hz-group-head-row { display: flex; align-items: center; gap: 2px; }
  .hz-group-head-row .hz-group-head { flex: 1 1 auto; min-width: 0; width: auto; }
  /* The group row's two actions (its Jira issue, and + for a new session): one compact, borderless size; they pick up
     their colour on hover and keyboard focus. */
  .hz-group-new, .hz-group-jira { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 18px; padding: 0; border: 0; background: transparent; color: var(--faint); cursor: pointer; }
  .hz-group-new:hover, .hz-group-new:focus-visible, .hz-group-jira:hover, .hz-group-jira:focus-visible { color: var(--text); background: color-mix(in srgb, var(--text-bright) 8%, transparent); }
  .hz-archived-toggle { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding: 3px 5px 3px calc(var(--slot, 0px) + 4px); border: 0; background: transparent; color: var(--muted); font: inherit; font-size: .88em; cursor: pointer; text-align: left; }
  .hz-archived-toggle:hover { color: var(--text); }
  .hz-archived-toggle .hz-sess-count { font: inherit; }
  .hz-archived-clear { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 22px; padding: 0; border: 0; background: transparent; color: var(--faint); cursor: pointer; opacity: 0; }
  .hz-sess-archived:hover .hz-archived-clear, .hz-sess-archived:focus-within .hz-archived-clear { opacity: 1; }
  .hz-archived-clear:hover:not(:disabled) { color: var(--error); background: color-mix(in srgb, var(--error) 15%, transparent); }
  .hz-sess-archived .hz-archived-clear:disabled { opacity: .5; cursor: default; }
  .hz-sess.hz-sess-archived-row { opacity: .8; }
  /* The open row's menu must paint above the next repo/folder row, and the archived row's
     opacity would otherwise trap it (opacity makes a stacking context). Cards do the same. */
  .hz-sess.menu-open { z-index: 40; opacity: 1; }

  /* Multi-select: a tick replaces the row's state mark, and the bar under the
     list acts on this repo/folder's sessions only */
  /* The hover checkbox and the selection tick both sit in the row's leading slot, over its icon or emoji (which steps
     aside), so the title never moves: the pick is a button (it starts selecting), the tick is drawn by the row's own
     checkbox button. */
  .hz-sess-pick, .hz-sess-tick { position: absolute; left: calc(var(--slot, 5px) + 3px); top: 0; bottom: 0; display: flex; align-items: center; justify-content: center; width: 12px; }
  .hz-sess-pick { z-index: 2; padding: 0; border: 0; background: transparent; cursor: pointer; opacity: 0; }
  .hz-sess-tick { pointer-events: none; }
  .hz-sess:hover > .hz-sess-pick, .hz-sess > .hz-sess-pick:focus-visible { opacity: 1; }
  .hz-sess:has(> .hz-sess-pick):hover .hz-sess-mark, .hz-sess:has(> .hz-sess-pick:focus-visible) .hz-sess-mark, .hz-sess-selecting .hz-sess-mark { visibility: hidden; }
  .hz-sess.checked { background: color-mix(in srgb, var(--primary) 10%, transparent); }
  .hz-sess-selecting .hz-sess-name { color: var(--text); }
  .hz-bulk { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin: 3px 0 2px 3px; padding: 4px 6px; border: 1px solid var(--primary); background: color-mix(in srgb, var(--primary) 8%, transparent); }
  .hz-bulk-count { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--accent); font-size: var(--type-hint); font-weight: 600; white-space: nowrap; }
  .hz-bulk-working { color: var(--running); }
  .hz-bulk-link, .hz-bulk-cancel { flex: none; padding: 0 2px; border: 0; background: transparent; color: var(--muted); font-family: inherit; font-size: var(--type-hint); cursor: pointer; }
  .hz-bulk-link:hover, .hz-bulk-cancel:hover { color: var(--text); }
  .hz-bulk-archive, .hz-bulk-delete { flex: none; display: inline-flex; align-items: center; gap: 3px; padding: 1px 7px; border: 1px solid var(--error); background: transparent; color: var(--error); font-family: inherit; font-size: var(--type-hint); cursor: pointer; }
  .hz-bulk-archive { border-color: var(--border-strong); color: var(--text); }
  .hz-bulk-archive:hover:not(:disabled) { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 14%, transparent); }
  .hz-bulk-archive:disabled { opacity: .45; cursor: default; }
  .hz-bulk-delete:hover:not(:disabled) { background: color-mix(in srgb, var(--error) 20%, transparent); }
  .hz-bulk-delete:disabled { opacity: .45; cursor: default; }

  /* A narrow rail drops the task count and tightens the ribbon's labels, so nothing is clipped. */
  @container hz-scope (max-width: 230px) {
    .hz-group.hz-change-card .hz-group-hint { display: none; }
    .hz-rib-label { font-size: .58em; letter-spacing: 0; }
  }
  @container hz-scope (max-width: 270px) {
    .hz-scope-row :global(.hz-os-label) { display: none; }
  }
</style>
