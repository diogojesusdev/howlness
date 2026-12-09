import type { SessionSummary } from '@howlness/protocol';

/**
 * Desktop-notification text. A session tagged with an OpenSpec change says
 * which change and stage needs the user ("harden-auth · Review needs you"),
 * so the notification is actionable without opening the app; other sessions
 * keep the generic titles. Pure, so it is unit-tested.
 */
export type NotifyKind = 'question' | 'approval' | 'finished';

const GENERIC: Record<NotifyKind, string> = {
  question: 'howlness — question for you',
  approval: 'howlness — approval needed',
  finished: 'howlness — turn finished',
};

type Tagged = Pick<SessionSummary, 'openspec' | 'kind'> | null | undefined;

/** "Review", "Orchestrator" for a change's orchestrator, else null (a tagged session of no stage). */
function stageLabel(session: Tagged): string | null {
  const tag = session?.openspec;
  if (!tag) return null;
  if (tag.stage) return tag.stage;
  return session?.kind === 'orchestrator' ? 'Orchestrator' : null;
}

export function notifyTitle(kind: NotifyKind, session: Tagged): string {
  const change = session?.openspec?.change;
  if (!change) return GENERIC[kind];
  const who = [change, stageLabel(session)].filter(Boolean).join(' · ');
  return `howlness — ${who} ${kind === 'finished' ? 'finished' : 'needs you'}`;
}
