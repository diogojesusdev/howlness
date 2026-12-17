import type { SessionSummary } from '@howlness/protocol';

/**
 * Which session references in a reply become a chip and which stay plain text. `markdown.ts` writes a
 * `<span data-session-id>` placeholder for every `howlness​:session/<id>` link; the thread mounts the composer's chip
 * into the ones this says are real, and leaves the label as text for the rest — a chip that says "broken" is worse than
 * the words the agent wrote, and an archived session is not a place the reader can go.
 */
export type InlineSessionRef =
  | { kind: 'chip'; session: SessionSummary }
  | { kind: 'text'; reason: 'missing' | 'archived' };

export function inlineSessionRef(id: string | null | undefined, sessions: readonly SessionSummary[]): InlineSessionRef {
  const wanted = String(id ?? '').trim();
  const session = wanted ? sessions.find((item) => item.id === wanted) ?? null : null;
  if (!session) return { kind: 'text', reason: 'missing' };
  // An archived session has no row to open, and its own view is not somewhere the reader should land from a reply.
  if (session.archivedAt) return { kind: 'text', reason: 'archived' };
  return { kind: 'chip', session };
}
