import type { SessionSummary } from '@howlness/protocol';

/**
 * Desktop-notification text. A session tagged with an OpenSpec change says
 * which change and stage needs the user ("harden-auth · Review needs you"),
 * so the notification is actionable without opening the app; other sessions
 * keep the generic titles. Pure, so it is unit-tested.
 */
export type NotifyKind = 'question' | 'secret' | 'approval' | 'finished';

const GENERIC: Record<NotifyKind, string> = {
  question: 'howlness — question for you',
  secret: 'howlness — secret needed',
  approval: 'howlness — approval needed',
  finished: 'howlness — turn finished',
};

type Tagged = Pick<SessionSummary, 'openspec' | 'kind'> | null | undefined;

/** "Review", "Change Master" for a change's Change Master, else null (a tagged session of no stage). */
function stageLabel(session: Tagged): string | null {
  const tag = session?.openspec;
  if (!tag) return null;
  if (tag.stage) return tag.stage;
  return session?.kind === 'workspace-master' ? 'Change Master' : null;
}

export function notifyTitle(kind: NotifyKind, session: Tagged, count = 1): string {
  const change = session?.openspec?.change;
  const verb = kind === 'finished' ? 'finished' : 'needs you';
  // A batch of questions is one notification, and its title says how many are waiting.
  const many = kind === 'question' && count > 1 ? `${count} questions` : null;
  if (!change) {
    if (session?.kind === 'workspace-master') return `howlness — Workspace Master ${verb}`;
    return many ? `howlness — ${many} for you` : GENERIC[kind];
  }
  const who = [change, stageLabel(session)].filter(Boolean).join(' · ');
  return many ? `howlness — ${who} · ${many}` : `howlness — ${who} ${verb}`;
}
