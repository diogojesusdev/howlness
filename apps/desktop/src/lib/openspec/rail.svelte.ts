import type { ChangeSummary, Scope, SessionSummary } from '@howlness/protocol';
import { addRailGrouper, type RailGroup } from '../railGroups';
import { store } from '../store.svelte';
import { groupVisible, pickedChange } from './changePick';
import { needsByChange } from './needs';
import { fetchOverview, liveState, onOpenSpecChanged, orchestratorOf } from './openspec.svelte';
import OrchestratorCard from './OrchestratorCard.svelte';
import { progressView } from './progress.svelte';
import { byAttention, iterationLabels, rowInfo } from './sessionList';
// The rail shows OpenSpec cards before any OpenSpec view mounts.
import './openspec.css';

/**
 * The rail in an OpenSpec folder: its sessions grouped by change (the change
 * name, its step and task progress, the change's orchestrator card first),
 * untagged sessions under "Other". Registered once from main.ts through the
 * generic `addRailGrouper` hook, so the rail itself knows nothing of OpenSpec.
 */

/** Active changes without sessions still get a group (and an orchestrator card), up to this many. */
const EMPTY_GROUPS = 5;
export const OTHER_GROUP = '__other';

/** The change list of each OpenSpec scope the rail shows, kept fresh by `openspec.changed`. */
class RailChanges {
  byScope = $state<Record<string, ChangeSummary[]>>({});
  archivedByScope = $state<Record<string, ChangeSummary[]>>({});
  #watched = new Set<string>();

  /** The scope's archived changes, newest first (empty until loaded). */
  archived(scopeId: string): ChangeSummary[] {
    this.changes(scopeId);
    return this.archivedByScope[scopeId] ?? [];
  }

  /** The change the folder shows: the pick if it exists, else the newest open change. */
  selected(scopeId: string): string | null {
    const active = this.changes(scopeId);
    if (!active) return null;
    return pickedChange(progressView.pick(scopeId), active, this.archived(scopeId));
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
      // A change that appears after the first load (the orchestrator just created it) becomes the shown one.
      const before = this.byScope[scopeId];
      const added = before ? overview.changes.filter((change) => !before.some((old) => old.id === change.id)) : [];
      if (added.length) progressView.choose(scopeId, added[0]!.id);
      this.byScope = { ...this.byScope, [scopeId]: overview.changes };
      this.archivedByScope = { ...this.archivedByScope, [scopeId]: overview.archived };
    } catch {
      // Not (or no longer) an OpenSpec root: the rail shows the flat list.
    }
  }
}

export const railChanges = new RailChanges();

const groupState = (sessions: SessionSummary[]): 'running' | 'needs' | null => {
  const states = sessions.map(liveState);
  return states.includes('needs') ? 'needs' : states.includes('running') ? 'running' : null;
};

export function openspecGroups(scope: Scope, sessions: SessionSummary[]): RailGroup[] | null {
  if (!scope.openspec) return null;
  const changes = railChanges.changes(scope.id) ?? [];
  const everySession = store.app?.sessions ?? [];
  const ofScope = everySession.filter((session) => session.scopeId === scope.id && session.kind !== 'review');
  // Iteration numbers count the archived sessions too, so a number never moves.
  const labels = iterationLabels(ofScope);
  const describe = (session: SessionSummary) => rowInfo(session, { labels, all: everySession });
  const archivedByChange = new Map<string, SessionSummary[]>();
  for (const session of ofScope) {
    const change = session.openspec?.change;
    if (!session.archivedAt || !change) continue;
    archivedByChange.set(change, [...(archivedByChange.get(change) ?? []), session]);
  }
  for (const list of archivedByChange.values()) list.sort((a, b) => Date.parse(b.archivedAt ?? '') - Date.parse(a.archivedAt ?? ''));

  const byChange = new Map<string, SessionSummary[]>();
  const other: SessionSummary[] = [];
  for (const session of sessions) {
    const change = session.openspec?.change;
    if (!change) {
      other.push(session);
      continue;
    }
    const list = byChange.get(change) ?? [];
    // The change's orchestrator is its group's card, not a row.
    if (!(session.kind === 'orchestrator' && !session.openspec?.stage)) list.push(session);
    byChange.set(change, list);
  }
  const groups: RailGroup[] = [];
  const make = (name: string, summary: ChangeSummary | null, index: number): RailGroup => {
    const list = byAttention(byChange.get(name) ?? []);
    const archived = archivedByChange.get(name) ?? [];
    const orchestrator = orchestratorOf(scope.id, name);
    const tasks = summary?.tasks ? ` · ${summary.tasks.done}/${summary.tasks.total}` : '';
    return {
      key: name,
      label: name,
      hint: summary ? `${summary.label}${tasks}` : 'not active',
      title: summary ? `${summary.title} · ${summary.step}: ${summary.label}${tasks ? ` · tasks${tasks.slice(2)}` : ''}` : `${name} (archived or not on disk)`,
      state: groupState(orchestrator ? [...list, orchestrator] : list),
      sessions: list,
      lead: summary || orchestrator ? OrchestratorCard : undefined,
      keepEmpty: !!orchestrator || (!!summary && (index < EMPTY_GROUPS || archived.length > 0)),
      describe,
      archived,
    };
  };
  changes.forEach((summary, index) => groups.push(make(summary.id, summary, index)));
  const known = new Set(changes.map((summary) => summary.id));
  for (const name of byChange.keys()) if (!known.has(name)) groups.push(make(name, null, EMPTY_GROUPS));
  if (other.length) {
    const ordered = [...byAttention(other.filter((session) => session.kind !== 'temporary')), ...byAttention(other.filter((session) => session.kind === 'temporary'))];
    groups.push({ key: OTHER_GROUP, label: 'Other', hint: 'not tagged with a change', sessions: ordered, state: groupState(other), describe });
  }
  // Only the selected change's group stays (the others keep running), plus any that waits for the user.
  const selected = railChanges.selected(scope.id);
  const needs = needsByChange(everySession, scope.id);
  return groups.filter((group) => group.key === OTHER_GROUP || groupVisible(group.key, selected, needs.has(group.key)));
}

let registered = false;

/** Called once from main.ts. */
export function registerOpenSpecRail(): void {
  if (registered) return;
  registered = true;
  addRailGrouper(openspecGroups);
}
