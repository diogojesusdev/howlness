import type { SessionSummary } from '@howlness/protocol';

/**
 * What an orchestrator drives: the sessions it started (`launchedBy`) or
 * messaged (`messagedBy`), as MAI Workstation shows them under its
 * orchestrator card (`orchestratedSessions` in pbiBoard.js).
 */

/** The two kinds of lead session: one orchestrator per workspace, one change master per active change. */
export type LeadRole = 'orchestrator' | 'change master';

/**
 * What a session leads, or null for an ordinary one. Mirrors the engine's `leadRole`: a lead has the orchestrator kind,
 * and a change master also carries the tag of its change (with no stage).
 */
export function leadRole(session: Pick<SessionSummary, 'kind' | 'openspec'>): LeadRole | null {
  if (session.kind !== 'orchestrator') return null;
  if (!session.openspec) return 'orchestrator';
  return session.openspec.stage ? null : 'change master';
}

/** The workspace's orchestrator among `sessions` (not archived), or null before it was first used. */
export const findOrchestrator = (sessions: SessionSummary[], scopeId: string): SessionSummary | null =>
  sessions.find((session) => session.scopeId === scopeId && !session.archivedAt && leadRole(session) === 'orchestrator') ?? null;

/** The change master of `change` among `sessions` (not archived), or null before it was first used. */
export const findChangeMaster = (sessions: SessionSummary[], scopeId: string, change: string): SessionSummary | null =>
  sessions.find((session) => session.scopeId === scopeId && !session.archivedAt && session.openspec?.change === change
    && leadRole(session) === 'change master') ?? null;

export type LaunchedState = 'needs' | 'running' | 'error' | 'idle';

/** A session waiting on a question is still mid-turn for the engine, but it waits on the user. */
export function launchedState(session: SessionSummary): LaunchedState {
  if (session.state === 'needs' || (session.hasQuestions && session.state === 'running')) return 'needs';
  if (session.state === 'running') return 'running';
  if (session.state === 'error' || session.state === 'interrupted') return 'error';
  return 'idle';
}

/** How the rail and its cards mark a session: `needs` is a question mark (it waits for the user), `running` and
 * `failed` are dots, `done` is a check once its last turn ended, and a session that never ran gets no mark at all. */
export type SessionMark = 'needs' | 'running' | 'failed' | 'done' | '';

export function stateMark(session: SessionSummary): SessionMark {
  const state = launchedState(session);
  if (state === 'error') return 'failed';
  if (state !== 'idle') return state;
  return session.lastTurnEndedAt ? 'done' : '';
}

const pending = (session: SessionSummary) => {
  const state = launchedState(session);
  return state === 'needs' || state === 'running';
};

/** Whether `orchestrator` started or messaged `session`. */
export const drivenBy = (session: SessionSummary, orchestratorId: string): boolean =>
  session.id !== orchestratorId && (session.launchedBy === orchestratorId || session.messagedBy === orchestratorId);

const time = (value: string | null | undefined) => Date.parse(value ?? '') || 0;

/** When the orchestrator last started or messaged it. */
const launchedAt = (session: SessionSummary, orchestratorId: string) => Math.max(
  session.launchedBy === orchestratorId ? time(session.createdAt) : 0,
  session.messagedBy === orchestratorId ? time(session.messagedAt) : 0,
);

const RANK: Record<LaunchedState, number> = { needs: 0, running: 1, error: 2, idle: 3 };

/**
 * The sessions to show under a lead: every one it started or messaged, including
 * the ones that already finished and the ones of earlier requests, so the block
 * does not lose a session the moment it ends or the user asks the lead something
 * new. Needs-you first, then running, failed, the rest; newest first within each.
 * Archived, temporary and sub-agent sessions are left out; another lead is kept
 * when this one messaged it (the orchestrator handing a change to its change master).
 * `sinceRequest` narrows that to what still works or waits plus what this lead
 * started or messaged since the user's last request to it (`requestAt`), which is
 * what the OpenSpec panel folds away as "earlier".
 */
export function launchedSessions(orchestrator: SessionSummary, sessions: SessionSummary[], options: { sinceRequest?: boolean } = {}): SessionSummary[] {
  const since = time(orchestrator.requestAt ?? orchestrator.createdAt);
  return sessions
    .filter((session) => drivenBy(session, orchestrator.id) && !session.archivedAt && !session.parentId
      && session.kind !== 'temporary')
    .filter((session) => !options.sinceRequest || pending(session) || launchedAt(session, orchestrator.id) >= since)
    .sort((a, b) => RANK[launchedState(a)] - RANK[launchedState(b)]
      || time(b.lastTurnEndedAt ?? b.updatedAt) - time(a.lastTurnEndedAt ?? a.updatedAt));
}

/** The sessions it started or messaged that still work or wait for the user ("Orchestrating… waiting for …"). */
export function waitingFor(orchestrator: SessionSummary, sessions: SessionSummary[]): SessionSummary[] {
  return launchedSessions(orchestrator, sessions).filter(pending);
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * What a session marked `needs` waits for: the user, or the session its question went to
 * (ask_user with ask="parent").
 */
export function waitingText(session: SessionSummary): string {
  const asked = session.questionFor;
  return asked ? `Waiting for ${asked.title}` : 'Waiting for your answer';
}

/** The line under a launched session's name (MAI's `subtitleOf`). */
export function launchedLine(session: SessionSummary): { text: string; tone: '' | 'amber' | 'green' | 'red' } {
  switch (launchedState(session)) {
    case 'needs': return { text: waitingText(session), tone: 'amber' };
    case 'running': return { text: 'Working…', tone: 'green' };
    case 'error': return { text: session.state === 'interrupted' ? 'Stopped' : 'Failed · see the session', tone: 'red' };
    default: return session.lastResult
      ? { text: `Finished · “${clip(session.lastResult.replace(/\s+/g, ' '), 90)}”`, tone: '' }
      : { text: 'Idle', tone: '' };
  }
}

/**
 * The rail's order with the sessions a session started (`launchedBy`) right under their launcher,
 * marked `nested`: an orchestrator's, or any other session's. Sessions it only messaged stay where
 * they are; a launcher that is not in the list leaves its sessions where they are; everything else
 * keeps its order.
 */
export function nestLaunched(sessions: SessionSummary[]): Array<{ session: SessionSummary; nested: boolean }> {
  const ids = new Set(sessions.map((session) => session.id));
  const childrenOf = new Map<string, SessionSummary[]>();
  const nested = new Set<string>();
  for (const session of sessions) {
    const by = session.launchedBy;
    if (!by || !ids.has(by) || by === session.id) continue;
    const list = childrenOf.get(by) ?? [];
    list.push(session);
    childrenOf.set(by, list);
    nested.add(session.id);
  }
  const out: Array<{ session: SessionSummary; nested: boolean }> = [];
  const seen = new Set<string>();
  const add = (session: SessionSummary, isNested: boolean) => {
    if (seen.has(session.id)) return;
    seen.add(session.id);
    out.push({ session, nested: isNested });
    for (const child of childrenOf.get(session.id) ?? []) add(child, true);
  };
  for (const session of sessions) if (!nested.has(session.id)) add(session, false);
  // A launch cycle has no root: keep those where they are rather than dropping them.
  for (const session of sessions) add(session, false);
  return out;
}

/**
 * Whether a session is an orchestrator: one opened as such (`kind`), or a work session that runs the
 * Orchestrator agent preset.
 */
export const isOrchestrator = (session: Pick<SessionSummary, 'kind' | 'presetId'>): boolean =>
  session.kind === 'orchestrator' || session.presetId === 'orchestrator';

/**
 * Where "Back" goes from a session: the session that started it (`launchedBy`), or else the orchestrator
 * that last messaged it (`messagedBy`). Null when neither is known or still exists.
 */
export function parentOf(session: SessionSummary, sessions: SessionSummary[]): { session: SessionSummary; orchestrator: boolean } | null {
  for (const id of [session.launchedBy, session.messagedBy]) {
    if (!id || id === session.id) continue;
    const parent = sessions.find((item) => item.id === id);
    if (parent) return { session: parent, orchestrator: isOrchestrator(parent) };
  }
  return null;
}

/**
 * What the pulsing contact mark says, or '' when the session is not in active communication with its lead
 * (the engine's `session.contact`, set while the lead waits on it, a question is open between them, or a
 * message is still unread).
 */
export function contactTitle(session: SessionSummary, sessions: SessionSummary[]): string {
  const contact = session.contact;
  if (!contact) return '';
  const lead = sessions.find((item) => item.id === contact.with);
  const name = lead ? leadRole(lead) ?? lead.title : 'its orchestrator';
  switch (contact.reason) {
    case 'waiting': return `In contact with the ${name}: it is waiting for this session`;
    case 'question': return `In contact with the ${name}: a question is open between them`;
    case 'failed': return `This session failed and the ${name} was told. It can retry it or ask you.`;
    case 'retrying': return `The ${name} is retrying this session after a failure`;
    default: return `In contact with the ${name}: a message between them is not read yet`;
  }
}

/** What the session header says about a failure being handled: the engine retrying, or a lead told of it or recovering it. */
export function recoveryLabel(session: SessionSummary, sessions: SessionSummary[]): { label: string; title: string; tone: 'warn' | 'error' } | null {
  const recovery = session.recovery;
  if (!recovery) return null;
  const lead = recovery.lead ? sessions.find((item) => item.id === recovery.lead) : null;
  const name = lead ? leadRole(lead) ?? lead.title : 'the orchestrator';
  const used = recovery.cap ? ` (${recovery.recoveries ?? 0} of ${recovery.cap} recoveries used)` : '';
  switch (recovery.phase) {
    case 'retrying':
      return { label: `retrying ${recovery.attempt ?? 1}/${recovery.max ?? 1}`, title: 'A temporary provider error: howlness is retrying this turn by itself after a short wait', tone: 'warn' };
    case 'recovering':
      return { label: `${name} retrying`, title: `The ${name} is recovering this session${used}`, tone: 'warn' };
    default:
      return { label: `${name} told`, title: `This session ${session.state === 'interrupted' ? 'was interrupted' : 'failed'} and the ${name} was told${used}`, tone: 'error' };
  }
}
