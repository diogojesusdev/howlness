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

/** "Review", "Change master" for a change's change master, else null (a tagged session of no stage). */
function stageLabel(session: Tagged): string | null {
  const tag = session?.openspec;
  if (!tag) return null;
  if (tag.stage) return tag.stage;
  return session?.kind === 'orchestrator' ? 'Change master' : null;
}

export function notifyTitle(kind: NotifyKind, session: Tagged): string {
  const change = session?.openspec?.change;
  const verb = kind === 'finished' ? 'finished' : 'needs you';
  if (!change) return session?.kind === 'orchestrator' ? `howlness — Orchestrator ${verb}` : GENERIC[kind];
  const who = [change, stageLabel(session)].filter(Boolean).join(' · ');
  return `howlness — ${who} ${verb}`;
}
