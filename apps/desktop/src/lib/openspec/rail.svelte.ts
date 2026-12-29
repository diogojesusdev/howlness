import type { ChangeSummary, Scope, SessionSummary } from '@howlness/protocol';
import LeadCard from '../components/LeadCard.svelte';
import { leadRole } from '../orchestration';
import { railSummaryState } from '../railSummary';
import { addRailGrouper, type RailGroup } from '../railGroups';
import { fmtSpent, spentTitle } from '../format';
import { store } from '../store.svelte';
import { needsByChange, needsYou } from './needs';
import { fetchOverview, onOpenSpecChanged } from './openspec.svelte';
import { progressView } from './progress.svelte';
import { byStart, pinNormalFirst } from './sessionList';
import { changeMasterChanges, changeShowsLead, sessionsByChange } from './sessionsByChange';
import { ribbonSegments } from './stageRibbon';
// The rail shows OpenSpec cards before any OpenSpec view mounts.
import './openspec.css';

/**
 * The rail in an OpenSpec folder: its sessions grouped by change (the change
 * name, its step and task progress, the Change Master's card first),
 * untagged sessions under "Other". Registered once from main.ts through the
 * generic `addRailGrouper` hook, so the rail itself knows nothing of OpenSpec.
 */

export const OTHER_GROUP = '__other';

/** The change list of each OpenSpec scope the rail shows, kept fresh by `openspec.changed`. */
class RailChanges {
  byScope = $state<Record<string, ChangeSummary[]>>({});
  archivedByScope = $state<Record<string, ChangeSummary[]>>({});
  /** The branch of each scope's own folder as last read (null without git). */
  branchByScope = $state<Record<string, string | null>>({});
  #watched = new Set<string>();

  /** The scope's archived changes, newest first (empty until loaded). */
  archived(scopeId: string): ChangeSummary[] {
    this.changes(scopeId);
    return this.archivedByScope[scopeId] ?? [];
  }

  /** The change the folder shows: the pick if it is open, else the one open change of the branch. Null when there is none or several. */
  selected(scopeId: string): string | null {
    const active = this.changes(scopeId);
    if (!active) return null;
    return progressView.view(scopeId, { changes: active, branch: this.branchByScope[scopeId] ?? null }).id;
  }

  /** The scope's active changes (null until loaded); the first call starts watching the scope. */
  changes(scopeId: string): ChangeSummary[] | null {
    if (!this.#watched.has(scopeId)) {
      this.#watched.add(scopeId);
      // Not inside the caller's reactive read: loading writes state.
      queueMicrotask(() => {
        onOpenSpecChanged(scopeId, () => void this.load(scopeId), 400);
        void this.load(scopeId);
      });
    }
    return this.byScope[scopeId] ?? null;
  }

  async load(scopeId: string): Promise<void> {
    try {
      const overview = await fetchOverview(scopeId);
      // A change that appears after the first load on the same branch (the Workspace Master just created it) becomes
      // the shown one. After a branch switch the new branch's change is derived instead (ADR-0082): a change that
      // appears with the branch is not a new one.
      const before = this.byScope[scopeId];
      const sameBranch = (this.branchByScope[scopeId] ?? null) === (overview.branch ?? null);
      const added = before && sameBranch ? overview.changes.filter((change) => !before.some((old) => old.id === change.id)) : [];
      if (added.length === 1) progressView.choose(scopeId, added[0]!.id);
      this.byScope = { ...this.byScope, [scopeId]: overview.changes };
      this.archivedByScope = { ...this.archivedByScope, [scopeId]: overview.archived };
      this.branchByScope = { ...this.branchByScope, [scopeId]: overview.branch ?? null };
    } catch {
      // Not (or no longer) an OpenSpec root: the rail shows the flat list.
    }
  }
}

export const railChanges = new RailChanges();

/** The group head's one summary mark: the most urgent state of its sessions (needs, then failed, then running). The question of
 * the session on screen is not repeated on it. */
const groupState = (sessions: SessionSummary[]) => railSummaryState(sessions.filter((session) => session.id !== store.sessionId || !needsYou(session)));

export function openspecGroups(scope: Scope, sessions: SessionSummary[]): RailGroup[] | null {
  if (!scope.openspec) return null;
  const changes = railChanges.changes(scope.id) ?? [];
  const archivedByName = new Map(railChanges.archived(scope.id).map((change) => [change.name, change]));
  const index = store.sessionIndex;
  const everySession = index.rail;
  const ofScope = (index.railByScope.get(scope.id) ?? []).filter((session) => session.kind !== 'review');
  const archivedByChange = new Map<string, SessionSummary[]>();
  for (const session of ofScope) {
    const change = session.openspec?.change;
    if (!session.archivedAt || !change || leadRole(session)) continue;
    archivedByChange.set(change, [...(archivedByChange.get(change) ?? []), session]);
  }
  for (const list of archivedByChange.values()) list.sort((a, b) => Date.parse(b.archivedAt ?? '') - Date.parse(a.archivedAt ?? ''));

  const { byChange, other } = sessionsByChange(sessions, everySession, ofScope, index);
  const groups: RailGroup[] = [];
  const make = (name: string, summary: ChangeSummary | null): RailGroup => {
    const list = pinNormalFirst(byChange.get(name) ?? []);
    const archived = archivedByChange.get(name) ?? [];
    const master = index.changeMaster(scope.id, name);
    const archivedChange = summary ? null : archivedByName.get(name) ?? null;
    const leadShown = changeShowsLead({ active: !!summary, archived: !!archivedChange, master: !!master });
    const tasks = summary?.tasks ? `${summary.tasks.done}/${summary.tasks.total}` : '';
    const spent = fmtSpent(summary?.spent);
    return {
      key: name,
      label: name,
      // The step ("Verifying") is in the tooltip: the card keeps the room for the change's name.
      hint: summary ? tasks : 'not active',
      cost: spent || null,
      title: summary ? `${summary.title} · ${summary.step}: ${summary.label}${tasks ? ` · tasks ${tasks}` : ''}${spent ? `\n${spentTitle(summary.spent)}` : ''}` : `${name} (archived or not on disk)`,
      state: groupState(master ? [...list, master] : list),
      sessions: list,
      // Every active or archived change has a Change Master card, even before it is first used; a change whose folder
      // is gone keeps it while its Change Master remains (ADR-0023, ADR-0024).
      lead: leadShown ? LeadCard : undefined,
      keepEmpty: leadShown,
      ...(archivedChange ? { leadReadOnly: true } : {}),
      changeArchived: !!archivedChange,
      stages: summary ? ribbonSegments(summary, list) : archivedChange ? ribbonSegments(archivedChange, archived) : null,
      archived,
    };
  };
  for (const summary of changes) groups.push(make(summary.id, summary));
  const known = new Set(changes.map((summary) => summary.id));
  // A Change Master is never deleted or archived (ADR-0023), so its change keeps a group even when the change is
  // archived or its folder is gone.
  for (const name of new Set([...byChange.keys(), ...changeMasterChanges(ofScope)])) if (!known.has(name)) groups.push(make(name, null));
  // A plain new session lands in "Other": show that group for its draft too, so the draft is already where the row will be.
  const plainDraft = !!store.draft && store.draft.scopeId === scope.id && !store.draftChange
    && !(store.stageDraft && store.stageDraft.scopeId === scope.id);
  if (other.length || plainDraft) {
    const ordered = [...byStart(other.filter((session) => session.kind !== 'temporary')), ...byStart(other.filter((session) => session.kind === 'temporary'))];
    groups.push({ key: OTHER_GROUP, label: 'Other', title: 'Other: sessions not tagged with a change', sessions: ordered, state: groupState(other) });
  }
  // Every change keeps its own collapsible group: the rail lists them all, and the panel follows the group clicked.
  return groups;
}

let registered = false;

/** Called once from main.ts. */
export function registerOpenSpecRail(): void {
  if (registered) return;
  registered = true;
  addRailGrouper(openspecGroups);
}
