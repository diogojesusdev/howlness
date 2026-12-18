import type { SessionSummary } from '@howlness/protocol';

type Linked = Pick<SessionSummary, 'id' | 'parentId' | 'openspec'>;

/**
 * The OpenSpec change a session belongs to: its own tag, or for a sub-agent (which has no tag of its own) the change
 * of the nearest tagged session up its parent chain. Null for a session of no change.
 */
export function changeOf(session: Linked | null | undefined, all: readonly Linked[]): string | null {
  return changeOfIn(session, new Map(all.map((item) => [item.id, item])));
}

/**
 * `changeOf` against an index built once (`SessionIndex.byId`): a mounted message asks for its session's change, and
 * building a Map of every session per message was 10 ms at 800 sessions x 300 messages on each session-list change.
 */
export function changeOfIn(session: Linked | null | undefined, byId: ReadonlyMap<string, Linked>): string | null {
  let current: Linked | undefined = session ?? undefined;
  for (let depth = 0; current && depth < 10; depth += 1) {
    if (current.openspec?.change) return current.openspec.change;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return null;
}
