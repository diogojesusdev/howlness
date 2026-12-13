import type { SessionSummary } from '@howlness/protocol';

/**
 * The order the user dragged the rail's sessions into, per repo or folder. It is the rail's own view of
 * the list, kept in localStorage like its expanded rows and its panel sizes: the window comes back the way
 * it was left, and a session that updates does not move a row.
 *
 * A session the order does not know yet (a new one, a restored one, one that came back from the
 * orchestrator's card) shows above the ranked ones, newest created first. `createdAt` never changes, so
 * an unranked row holds its place too, however often the session runs.
 */
const KEY = 'howlness.rail.sessionOrder';

/** Session ids in the rail's order, by scope id. */
export type SessionOrder = Record<string, string[]>;

export function readSessionOrder(): SessionOrder {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const order: SessionOrder = {};
    for (const [scopeId, ids] of Object.entries(parsed)) {
      if (Array.isArray(ids)) order[scopeId] = ids.filter((id): id is string => typeof id === 'string' && !!id);
    }
    return order;
  } catch {
    return {};
  }
}

export function writeSessionOrder(order: SessionOrder): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(order));
  } catch {
    // storage can be unavailable: the order still holds until the window closes
  }
}

/** The rail's rule for the rows it has no order for: temporary runs last, then newest created first. */
export const defaultRailOrder = (a: SessionSummary, b: SessionSummary): number =>
  Number(a.kind === 'temporary') - Number(b.kind === 'temporary') || Date.parse(b.createdAt) - Date.parse(a.createdAt);

/**
 * The scope's sessions in its stored order. An id in the order that the list does not have (an archived or
 * a deleted session) is skipped, and the sessions it does not know are put above the ranked ones.
 */
export function orderedSessions(sessions: SessionSummary[], order: readonly string[] | undefined): SessionSummary[] {
  const rank = new Map<string, number>();
  for (const id of order ?? []) {
    if (!rank.has(id)) rank.set(id, rank.size);
  }
  if (rank.size === 0) return [...sessions].sort(defaultRailOrder);
  const ranked: SessionSummary[] = [];
  const fresh: SessionSummary[] = [];
  for (const session of sessions) (rank.has(session.id) ? ranked : fresh).push(session);
  ranked.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  fresh.sort(defaultRailOrder);
  return [...fresh, ...ranked];
}

/** One row of the rail as `nestLaunched` gives them: a session, whether another row is its launcher, and whether it is
 * that session's sub-agent (a worker, never a session of the user's own). */
export interface RailRow {
  session: SessionSummary;
  nested: boolean;
  worker: boolean;
}

/**
 * The rail's rows as blocks: a top-level row and the rows nested under it. A block moves and drops as one,
 * because the nested rows follow their launcher (a drop between them would not hold).
 */
export interface RailBlock {
  /** The id of the block's top-level session. */
  rootId: string;
  /** The id of its last row (the block's own row when nothing is nested under it). */
  lastId: string;
  rows: RailRow[];
}

export function railBlocks(rows: readonly RailRow[]): RailBlock[] {
  const blocks: RailBlock[] = [];
  for (const row of rows) {
    const open = blocks[blocks.length - 1];
    if (row.nested && open) {
      open.rows.push(row);
      open.lastId = row.session.id;
      continue;
    }
    blocks.push({ rootId: row.session.id, lastId: row.session.id, rows: [row] });
  }
  return blocks;
}

/** The block roots with `moving` dropped above or below `target`; every other block keeps its place. */
export function moveBlock(roots: readonly string[], moving: string, target: string, side: 'before' | 'after'): string[] {
  if (moving === target) return [...roots];
  const rest = roots.filter((id) => id !== moving);
  const at = rest.indexOf(target);
  if (at < 0) return [...roots];
  rest.splice(side === 'after' ? at + 1 : at, 0, moving);
  return rest;
}

/**
 * The order without the repos and folders that are gone and the sessions that were deleted, so the key
 * does not grow. Returns `order` itself when nothing was dropped, so a caller can skip writing it.
 */
export function pruneSessionOrder(order: SessionOrder, scopeIds: readonly string[], sessionIds: readonly string[]): SessionOrder {
  const scopes = new Set(scopeIds);
  const sessions = new Set(sessionIds);
  let changed = false;
  const next: SessionOrder = {};
  for (const [scopeId, ids] of Object.entries(order)) {
    if (!scopes.has(scopeId)) {
      changed = true;
      continue;
    }
    const kept = ids.filter((id) => sessions.has(id));
    if (kept.length !== ids.length) changed = true;
    next[scopeId] = kept;
  }
  return changed ? next : order;
}
