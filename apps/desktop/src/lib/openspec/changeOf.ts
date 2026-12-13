import type { SessionSummary } from '@howlness/protocol';

type Linked = Pick<SessionSummary, 'id' | 'parentId' | 'openspec'>;

/**
 * The OpenSpec change a session belongs to: its own tag, or for a sub-agent (which has no tag of its own) the change
 * of the nearest tagged session up its parent chain. Null for a session of no change.
 */
export function changeOf(session: Linked | null | undefined, all: readonly Linked[]): string | null {
  const byId = new Map(all.map((item) => [item.id, item]));
  let current: Linked | undefined = session ?? undefined;
  for (let depth = 0; current && depth < 10; depth += 1) {
    if (current.openspec?.change) return current.openspec.change;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return null;
}
