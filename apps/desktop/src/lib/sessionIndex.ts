import type { SessionSummary } from '@howlness/protocol';
import { findChangeMaster, findWorkspaceMaster, launchedSessions, leadBlockRows, leadRole, subagentActivityBySpawner, type LeadBlockRow, type SubagentActivity } from './orchestration';
import { spawnerOf } from './openspec/sessionsByChange';
import { supersededStageSessions } from './openspec/stageSupersede';
import { changeOfIn } from './openspec/changeOf';
import { railSessions } from './railSessions';

/** Options `launchedSessions` takes; two leads' lists differ by them, so they are part of the memo key. */
export interface LaunchedListOptions {
  sinceRequest?: boolean;
  leads?: boolean;
}

/**
 * One compiled view of the app's session list, built once per change of that list (`store.sessionIndex`, a `$derived`)
 * instead of walking all sessions again for every row, group and card: the rail's own filters, the lead lookups, each
 * lead's launched list and block rows, the sub-agents of a session, the superseded stage runs, the change a session
 * belongs to and the activity marks of sub-agent spawners. Everything here is a pure function of the list, memoised
 * lazily the first time a row or card asks for it.
 */
export class SessionIndex {
  /** Every session the app has, the same array the store holds. */
  readonly all: SessionSummary[];
  /** The sessions the rail may draw, count or search (`railSessions`: no hook runs, no sub-agents). */
  readonly rail: SessionSummary[];
  /** Session by id: O(1) instead of a `find` over every session for each lookup. */
  readonly byId = new Map<string, SessionSummary>();
  /** Every session per scope, in the list's own order. */
  readonly byScope = new Map<string, SessionSummary[]>();
  /** Rail sessions per scope, in the list's own order. */
  readonly railByScope = new Map<string, SessionSummary[]>();
  /** Sub-agents working or waiting for the user, by spawner, for the rail's marks. */
  readonly subagentActivity: Map<string, SubagentActivity>;
  /** Stage runs a newer run of the same stage replaced (see `supersededStageSessions`). */
  readonly superseded: Set<string>;

  readonly #workspaceMasters = new Map<string, SessionSummary | null>();
  readonly #changeMasters = new Map<string, SessionSummary | null>();
  readonly #launched = new Map<string, SessionSummary[]>();
  readonly #blocks = new Map<string, LeadBlockRow[]>();
  readonly #children = new Map<string, SessionSummary[]>();
  readonly #spawners = new Map<string, SessionSummary | null>();
  readonly #changes = new Map<string, string | null>();
  readonly #homes = new Map<string, string>();

  constructor(sessions: SessionSummary[]) {
    this.all = sessions;
    this.rail = railSessions(sessions);
    for (const session of sessions) {
      this.byId.set(session.id, session);
      const all = this.byScope.get(session.scopeId);
      if (all) all.push(session);
      else this.byScope.set(session.scopeId, [session]);
    }
    for (const session of this.rail) {
      const list = this.railByScope.get(session.scopeId);
      if (list) list.push(session);
      else this.railByScope.set(session.scopeId, [session]);
    }
    for (const session of this.rail) {
      const launcher = session.launchedBy ? this.byId.get(session.launchedBy) : null;
      if (!launcher || leadRole(launcher) !== 'change master' || !launcher.openspec?.change) continue;
      if (launcher.scopeId === session.scopeId) continue;
      if (session.openspec && session.openspec.change !== launcher.openspec.change) continue;
      this.#homes.set(session.id, launcher.scopeId);
    }
    this.subagentActivity = subagentActivityBySpawner(sessions);
    this.superseded = supersededStageSessions(sessions);
    for (const session of sessions) {
      const parent = session.parentId;
      if (!parent || parent === session.id || session.archivedAt) continue;
      const list = this.#children.get(parent);
      if (list) list.push(session);
      else this.#children.set(parent, [session]);
    }
    for (const list of this.#children.values()) list.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  }

  /** The session with this id, or null. */
  session(id: string | null | undefined): SessionSummary | null {
    return id ? this.byId.get(id) ?? null : null;
  }

  /** The workspace's Workspace Master among the sessions, or null before it was first used. */
  workspaceMaster(scopeId: string): SessionSummary | null {
    if (!this.#workspaceMasters.has(scopeId)) this.#workspaceMasters.set(scopeId, findWorkspaceMaster(this.all, scopeId));
    return this.#workspaceMasters.get(scopeId) ?? null;
  }

  /** The Change Master of `change` in `scopeId`, or null before it was first used. */
  changeMaster(scopeId: string, change: string): SessionSummary | null {
    const key = `${scopeId}\n${change}`;
    if (!this.#changeMasters.has(key)) this.#changeMasters.set(key, findChangeMaster(this.all, scopeId, change));
    return this.#changeMasters.get(key) ?? null;
  }

  /** The sessions a lead started or messaged, ordered as the rail lists them (see `launchedSessions`). */
  launched(lead: SessionSummary, options: LaunchedListOptions = {}): SessionSummary[] {
    const key = `${lead.id}\u0000${options.sinceRequest ? 's' : ''}${options.leads ? 'l' : ''}`;
    let list = this.#launched.get(key);
    if (!list) {
      list = launchedSessions(lead, this.all, options);
      this.#launched.set(key, list);
    }
    return list;
  }

  /** The rows a lead's card draws under it (see `leadBlockRows`). */
  blockRows(lead: SessionSummary): LeadBlockRow[] {
    let rows = this.#blocks.get(lead.id);
    if (!rows) {
      rows = leadBlockRows(lead, this.all);
      this.#blocks.set(lead.id, rows);
    }
    return rows;
  }

  /** The non-archived sub-agents a session spawned, oldest first (see `subagentsOf`). */
  children(id: string): SessionSummary[] {
    return this.#children.get(id) ?? [];
  }

  /**
   * The scope whose Change Master launched this session in another repo of its multi-repo workspace: the session works
   * in its own scope, but the rail lists it under that Change Master's change. A sub-agent follows its spawner.
   */
  changeHome(session: SessionSummary): string | null {
    const owner = this.spawner(session) ?? session;
    return this.#homes.get(owner.id) ?? null;
  }

  /** The session at the top of this session's parent chain, or null when it is not a sub-agent. */
  spawner(session: SessionSummary): SessionSummary | null {
    let value = this.#spawners.get(session.id);
    if (value === undefined) {
      value = spawnerOf(session, this.byId);
      this.#spawners.set(session.id, value);
    }
    return value;
  }

  /** The OpenSpec change a session belongs to (its tag, or its spawner's), computed once per session and list. */
  change(session: SessionSummary | null | undefined): string | null {
    if (!session) return null;
    let value = this.#changes.get(session.id);
    if (value === undefined) {
      value = changeOfIn(session, this.byId);
      if (!value) {
        // An older cross-repo task has no tag yet: its Change Master still names the change it belongs to.
        const owner = this.spawner(session) ?? session;
        const launcher = this.#homes.has(owner.id) && owner.launchedBy ? this.byId.get(owner.launchedBy) : null;
        value = launcher?.openspec?.change ?? null;
      }
      this.#changes.set(session.id, value);
    }
    return value;
  }
}

export function buildSessionIndex(sessions: SessionSummary[]): SessionIndex {
  return new SessionIndex(sessions);
}
