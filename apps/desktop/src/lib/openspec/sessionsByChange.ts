import type { SessionSummary } from '@howlness/protocol';
import { launchedSessions, leadRole } from '../orchestration';
import type { SessionIndex } from '../sessionIndex';

/** The session at the top of a sub-agent's parent chain, or null for a session that is no sub-agent (or whose parent is gone). */
export function spawnerOf(session: SessionSummary, byId: Map<string, SessionSummary>): SessionSummary | null {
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

/**
 * Splits the rail's sessions into the change each belongs to and "Other" (no change). `everySession` is every session
 * of the app, `ofScope` those of the workspace being drawn. `index` is the app's compiled session index: with it the
 * lookup by id, each master's launched list and the spawner walk are computed once per list instead of per group.
 */
/**
 * Whether a change's rail group carries a lead card: every active change (even before its Change Master is opened), an
 * archived change (ADR-0024: it can host a Change Master, created when its card is opened), and a change whose folder
 * is gone while its Change Master remains (ADR-0023). Archived changes with no sessions get no group at all.
 */
export function changeShowsLead(input: { active: boolean; archived: boolean; master: boolean }): boolean {
  return input.active || input.archived || input.master;
}

/**
 * The changes whose Change Master session exists (never archived or deleted, ADR-0023), whether or not the change is
 * still active: an archived change or one whose folder is gone keeps its group so the Change Master card stays in the rail.
 */
export function changeMasterChanges(ofScope: readonly SessionSummary[]): string[] {
  const names = new Set<string>();
  for (const session of ofScope) {
    if (!session.archivedAt && leadRole(session) === 'change master' && session.openspec?.change) names.add(session.openspec.change);
  }
  return [...names];
}

export function sessionsByChange(
  sessions: SessionSummary[],
  everySession: SessionSummary[],
  ofScope: SessionSummary[],
  index?: SessionIndex,
): { byChange: Map<string, SessionSummary[]>; other: SessionSummary[] } {
  const byChange = new Map<string, SessionSummary[]>();
  const other: SessionSummary[] = [];
  const byId = index?.byId ?? new Map(everySession.map((session) => [session.id, session]));
  const spawner = (session: SessionSummary) => (index ? index.spawner(session) : spawnerOf(session, byId));
  // A session a Change Master launched belongs to that master's change even when untagged (a Developer session, say):
  // it is listed in the change group, pinned under the master, and never falls to "Other".
  const underMaster = new Set<string>();
  const masterChangeOf = new Map<string, string>();
  for (const master of ofScope.filter((session) => leadRole(session) === 'change master' && !session.archivedAt)) {
    const launched = index ? index.launched(master) : launchedSessions(master, everySession);
    const seen = new Set(launched.map((session) => session.id));
    // Main's `launchedSessions` stays scope-strict; a Change Master's task in a sibling repo of its multi-repo
    // workspace is known by the index's change home (ADR-0100).
    const homed = index
      ? everySession.filter((session) => !seen.has(session.id) && !session.archivedAt && !session.parentId && session.kind !== 'temporary'
        && session.launchedBy === master.id && index.changeHome(session) === master.scopeId)
      : [];
    for (const task of [...launched, ...homed]) {
      underMaster.add(task.id);
      if (master.openspec?.change) masterChangeOf.set(task.id, master.openspec.change);
    }
  }
  for (const session of sessions) {
    // A lead is a card (the Change Master's, the Workspace Master's), never a row.
    if (leadRole(session)) continue;
    // A hook's hidden run belongs to the session the hook ran for, wherever that one is drawn (the master's change too).
    const hooked = session.hookOf ? byId.get(session.hookOf) : undefined;
    // A sub-agent has no change tag of its own: it goes where the session that spawned it is, nested under it.
    const owner = hooked ? (spawner(hooked) ?? hooked) : spawner(session);
    if (owner && leadRole(owner) && !hooked) continue;
    const change = (owner ?? session).openspec?.change ?? masterChangeOf.get((owner ?? session).id);
    if (!change) {
      if (!underMaster.has(session.id)) other.push(session);
      continue;
    }
    byChange.set(change, [...(byChange.get(change) ?? []), session]);
  }
  return { byChange, other };
}
