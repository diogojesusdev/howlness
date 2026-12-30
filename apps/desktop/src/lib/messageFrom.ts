import type { MessageOrigin, SessionSummary } from '@howlness/protocol';
import { leadRole, type LeadRole } from './orchestration';

type Known = Pick<SessionSummary, 'kind' | 'openspec'>;

/**
 * The lead a message the user did not type came from, or null for an ordinary session.
 *
 * The engine tags only the Workspace Master's own messages `workspace-master`; every other sender, Change Masters and
 * OpenSpec stage leads included, is tagged `session`. Older transcripts tagged every `kind: workspace-master` session
 * `workspace-master`, so a sender session we know is judged by its own role first and never called the Workspace Master
 * just because the old tag says so.
 */
export function leadOfMessage(from: MessageOrigin | undefined, session: Known | null | undefined): LeadRole | null {
  const role = session ? leadRole(session) : null;
  if (role === 'change master') return 'change master';
  if (role === 'workspace-master') return 'workspace-master';
  if (session) return null;
  return from === 'workspace-master' ? 'workspace-master' : null;
}

/** The sender prefix on a message with a sender: "from Workspace Master", "from Change Master", "from session". */
export function senderPrefix(from: MessageOrigin | undefined, session: Known | null | undefined): string {
  if (from === 'app') return 'howlness · about';
  const lead = leadOfMessage(from, session);
  if (lead === 'workspace-master') return 'from Workspace Master';
  if (lead === 'change master') return 'from Change Master';
  return 'from session';
}
