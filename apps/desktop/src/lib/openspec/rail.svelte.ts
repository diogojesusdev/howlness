import type { ChangeSummary, Scope, SessionSummary } from '@howlness/protocol';
import LeadCard from '../components/LeadCard.svelte';
import { findChangeMaster, launchedSessions, leadRole } from '../orchestration';
import { addRailGrouper, type RailGroup } from '../railGroups';
import { fmtSpent, spentTitle } from '../format';
import { store } from '../store.svelte';
import { groupVisible, pickedChange } from './changePick';
import { needsByChange } from './needs';
import { fetchOverview, liveState, onOpenSpecChanged } from './openspec.svelte';
import { progressView } from './progress.svelte';
import { byAttention } from './sessionList';
// The rail shows OpenSpec cards before any OpenSpec view mounts.
import './openspec.css';

/**
 * The rail in an OpenSpec folder: its sessions grouped by change (the change
 * name, its step and task progress, the change master's card first),
 * untagged sessions under "Other". Registered once from main.ts through the
 * generic `addRailGrouper` hook, so the rail itself knows nothing of OpenSpec.
 */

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

/** The session at the top of a sub-agent's parent chain, or null for a session that is no sub-agent (or whose parent is gone). */
function spawnerOf(session: SessionSummary, byId: Map<string, SessionSummary>): SessionSummary | null {
  let current = session;
  const seen = new Set<string>();
  while (current.parentId && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = byId.get(current.parentId);
    if (!parent) break;
    current = parent;
  }
  return current === session ? null : current;
}

export function openspecGroups(scope: Scope, sessions: SessionSummary[]): RailGroup[] | null {
  if (!scope.openspec) return null;
  const changes = railChanges.changes(scope.id) ?? [];
  const everySession = store.app?.sessions ?? [];
  const ofScope = everySession.filter((session) => session.scopeId === scope.id && session.kind !== 'review');
  const archivedByChange = new Map<string, SessionSummary[]>();
  for (const session of ofScope) {
    const change = session.openspec?.change;
    if (!session.archivedAt || !change || leadRole(session)) continue;
    archivedByChange.set(change, [...(archivedByChange.get(change) ?? []), session]);
  }
  for (const list of archivedByChange.values()) list.sort((a, b) => Date.parse(b.archivedAt ?? '') - Date.parse(a.archivedAt ?? ''));

  const byChange = new Map<string, SessionSummary[]>();
  const other: SessionSummary[] = [];
  const byId = new Map(everySession.map((session) => [session.id, session]));
  // A session a change master launched is drawn once, in that master's "Launched by the change master" block: an
  // untagged one (a Developer session, say) must not show again under "Other".
  const underMaster = new Set(ofScope
    .filter((session) => leadRole(session) === 'change master' && !session.archivedAt)
    .flatMap((master) => launchedSessions(master, everySession).map((session) => session.id)));
  for (const session of sessions) {
    // A lead is a card (the change master's, the orchestrator's), never a row.
    if (leadRole(session)) continue;
    // A sub-agent has no change tag of its own: it goes where the session that spawned it is, nested under it.
    const owner = spawnerOf(session, byId);
    if (owner && leadRole(owner)) continue;
    const change = (owner ?? session).openspec?.change;
    if (!change) {
      if (!underMaster.has(session.id)) other.push(session);
      continue;
    }
    byChange.set(change, [...(byChange.get(change) ?? []), session]);
  }
  const groups: RailGroup[] = [];
  const make = (name: string, summary: ChangeSummary | null): RailGroup => {
    const list = byAttention(byChange.get(name) ?? []);
    const archived = archivedByChange.get(name) ?? [];
    const master = findChangeMaster(everySession, scope.id, name);
    const tasks = summary?.tasks ? ` · ${summary.tasks.done}/${summary.tasks.total}` : '';
    const spent = fmtSpent(summary?.spent);
    return {
      key: name,
      label: name,
      // The step ("Verifying") is in the tooltip: the row keeps the room for the change's name.
      hint: summary ? [tasks.slice(3), spent].filter(Boolean).join(' · ') : 'not active',
      title: summary ? `${summary.title} · ${summary.step}: ${summary.label}${tasks ? ` · tasks${tasks.slice(2)}` : ''}${spent ? `\n${spentTitle(summary.spent)}` : ''}` : `${name} (archived or not on disk)`,
      state: groupState(master ? [...list, master] : list),
      sessions: list,
      // Every active change has a change master, even before it is first used.
      lead: summary || master ? LeadCard : undefined,
      keepEmpty: !!summary || !!master,
      archived,
    };
  };
  for (const summary of changes) groups.push(make(summary.id, summary));
  const known = new Set(changes.map((summary) => summary.id));
  for (const name of byChange.keys()) if (!known.has(name)) groups.push(make(name, null));
  if (other.length) {
    const ordered = [...byAttention(other.filter((session) => session.kind !== 'temporary')), ...byAttention(other.filter((session) => session.kind === 'temporary'))];
    groups.push({ key: OTHER_GROUP, label: 'Other', hint: 'not tagged with a change', sessions: ordered, state: groupState(other) });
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
