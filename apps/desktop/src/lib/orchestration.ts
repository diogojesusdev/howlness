import type { SessionSummary } from '@howlness/protocol';

/**
 * What a Workspace Master drives: the sessions it started (`launchedBy`) or
 * messaged (`messagedBy`), as the legacy tool shows them under its
 * Workspace Master card (`orchestratedSessions` in pbiBoard.js).
 */

/** The two kinds of lead session: one Workspace Master per workspace, one Change Master per active change. */
export type LeadRole = 'workspace-master' | 'change master';

/**
 * What a session leads, or null for an ordinary one. Mirrors the engine's `leadRole`: a lead has the Workspace Master kind,
 * and a Change Master also carries the tag of its change (with no stage).
 */
export function leadRole(session: Pick<SessionSummary, 'kind' | 'openspec'>): LeadRole | null {
  if (session.kind !== 'workspace-master') return null;
  if (!session.openspec) return 'workspace-master';
  return session.openspec.stage ? null : 'change master';
}

/** The role's name in the app's words: "Workspace Master" or "Change Master". */
export const leadTitle = (role: LeadRole | null): string => (role === 'change master' ? 'Change Master' : 'Workspace Master');

/** What "Delete history" does to a lead, in one sentence (the Clear dialog's confirmation). */
export function leadClearNote(session: Pick<SessionSummary, 'state'>, role: LeadRole): string {
  const running = session.state === 'running';
  const name = leadTitle(role);
  return `Deletes this conversation: ${running ? 'the running turn is stopped, ' : ''}its history is removed and the ${name} stays in the sidebar, empty, keeping its place and settings; its own cost and tokens reset${role === 'change master' ? ', while its spend stays in the change\'s total' : ''}. The next message starts a fresh conversation.`;
}

/** The workspace's Workspace Master among `sessions` (not archived), or null before it was first used. */
export const findWorkspaceMaster = (sessions: SessionSummary[], scopeId: string): SessionSummary | null =>
  sessions.find((session) => session.scopeId === scopeId && !session.archivedAt && leadRole(session) === 'workspace-master') ?? null;

/** The Change Master of `change` among `sessions` (not archived), or null before it was first used. */
export const findChangeMaster = (sessions: SessionSummary[], scopeId: string, change: string): SessionSummary | null =>
  sessions.find((session) => session.scopeId === scopeId && !session.archivedAt && session.openspec?.change === change
    && leadRole(session) === 'change master') ?? null;

/**
 * Whether a lead's conversation is empty: it has no session yet, the user never wrote to it, or everything they wrote
 * is hidden by "Clear visually" (`clearedAt`, the stamp of the newest item the clear hid).
 */
export function leadIsEmpty(session: Pick<SessionSummary, 'requestAt'> | null, clearedAt: string | null = null): boolean {
  const lastPrompt = Date.parse(session?.requestAt ?? '');
  if (!Number.isFinite(lastPrompt)) return true;
  const cutoff = Date.parse(clearedAt ?? '');
  return Number.isFinite(cutoff) && lastPrompt <= cutoff;
}

export type LaunchedState = 'needs' | 'running' | 'error' | 'idle';

/** A session waiting on a question is still mid-turn for the engine, but it waits on the user. */
export function launchedState(session: SessionSummary): LaunchedState {
  if (session.state === 'needs' || (session.hasQuestions && session.state === 'running')) return 'needs';
  if (session.state === 'running') return 'running';
  if (session.state === 'error' || session.state === 'interrupted') return 'error';
  return 'idle';
}

/** How many of `sessions` are mid-turn (running, or waiting on the user): removing one of them loses live work. */
export const workingCount = (sessions: SessionSummary[]): number =>
  sessions.filter((session) => { const state = launchedState(session); return state === 'running' || state === 'needs'; }).length;

/** How the rail and its cards mark a session: `needs` is a question mark (it waits for the user), `running` and
 * `failed` are dots, `done` is a check once its last turn ended, and a session that never ran gets no mark at all. */
export type SessionMark = 'needs' | 'running' | 'failed' | 'done' | '';

export function stateMark(session: SessionSummary): SessionMark {
  const state = launchedState(session);
  if (state === 'error') return 'failed';
  if (state !== 'idle') return state;
  return session.lastTurnEndedAt ? 'done' : '';
}

/**
 * Whether the session marked `needs` waits on a tool approval (a permission request) rather than a question: the mark is
 * the red shield for one and the question mark for the other.
 */
export const awaitsApproval = (session: Pick<SessionSummary, 'awaitsApproval'>): boolean => session.awaitsApproval === true;

const pending = (session: SessionSummary) => {
  const state = launchedState(session);
  return state === 'needs' || state === 'running';
};

/** Whether `Workspace Master` started or messaged `session`. */
export const drivenBy = (session: SessionSummary, workspaceMasterId: string): boolean =>
  session.id !== workspaceMasterId && (session.launchedBy === workspaceMasterId || session.messagedBy === workspaceMasterId);

/**
 * Whether `session` belongs in `lead`'s list in the rail: a session of the lead's own workspace. A lead can message a
 * session of another workspace (`message_session` works across workspaces, and the engine records `messagedBy`), but
 * the two workspaces are not linked: the rail never draws a cross-workspace session under a Master, nor counts it.
 * Within a multi-repo workspace every member repo stays a workspace of its own in the rail (ADR-0062), so its scope
 * decides.
 */
export const inLeadWorkspace = (session: Pick<SessionSummary, 'scopeId'>, lead: Pick<SessionSummary, 'scopeId'>): boolean =>
  session.scopeId === lead.scopeId;

const time = (value: string | null | undefined) => Date.parse(value ?? '') || 0;

/** When the Workspace Master last started or messaged it. */
const launchedAt = (session: SessionSummary, workspaceMasterId: string) => Math.max(
  session.launchedBy === workspaceMasterId ? time(session.createdAt) : 0,
  session.messagedBy === workspaceMasterId ? time(session.messagedAt) : 0,
);

const RANK: Record<LaunchedState, number> = { needs: 0, running: 1, error: 2, idle: 3 };

/**
 * The sessions to show under a lead: every one it started or messaged in its own workspace (`inLeadWorkspace`),
 * including the ones that already finished and the ones of earlier requests, so the block
 * does not lose a session the moment it ends or the user asks the lead something
 * new. Needs-you first, then running, failed, the rest; newest first within each.
 * Archived, temporary and sub-agent sessions are left out, and so is a Change Master: it
 * belongs to its change (the rail nests it there), not to the Workspace Master that messaged it.
 * `leads` keeps it, for "what is this lead waiting for", which includes a Change Master it handed work to.
 * `sinceRequest` narrows that to what still works or waits plus what this lead
 * started or messaged since the user's last request to it (`requestAt`), which is
 * what the OpenSpec panel folds away as "earlier".
 */
export function launchedSessions(workspaceMaster: SessionSummary, sessions: SessionSummary[], options: { sinceRequest?: boolean; leads?: boolean } = {}): SessionSummary[] {
  const since = time(workspaceMaster.requestAt ?? workspaceMaster.createdAt);
  return sessions
    .filter((session) => inLeadWorkspace(session, workspaceMaster) && drivenBy(session, workspaceMaster.id) && !session.archivedAt && !session.parentId
      && session.kind !== 'temporary' && (options.leads || leadRole(session) !== 'change master'))
    .filter((session) => !options.sinceRequest || pending(session) || launchedAt(session, workspaceMaster.id) >= since)
    .sort((a, b) => RANK[launchedState(a)] - RANK[launchedState(b)]
      || time(b.lastTurnEndedAt ?? b.updatedAt) - time(a.lastTurnEndedAt ?? a.updatedAt));
}

/** The sessions it started or messaged that still work or wait for the user ("Orchestrating… waiting for …"). */
export function waitingFor(workspaceMaster: SessionSummary, sessions: SessionSummary[]): SessionSummary[] {
  return launchedSessions(workspaceMaster, sessions, { leads: true }).filter(pending);
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * What a session marked `needs` waits for: the user, or the session its question went to
 * (ask_user with ask="parent").
 */
export function waitingText(session: SessionSummary): string {
  const asked = session.questionFor;
  if (asked) return `Waiting for ${asked.title}`;
  return awaitsApproval(session) ? 'Waiting for you to allow a tool' : 'Waiting for your answer';
}

/**
 * The line for a session whose turn is held by a wait on another one (wait_for_session): what it waits for, and the reason
 * the agent gave for blocking. Empty when the session does not block. `withReason: false` is for the turn strip, which has
 * one short line and no room for the reason.
 */
export function blockingWaitText(session: Pick<SessionSummary, 'waiting'>, withReason = true): string {
  const wait = session.waiting;
  if (!wait) return '';
  const line = `Waiting on ${wait.title || 'a session'}`;
  return withReason && wait.reason ? `${line} — ${wait.reason}` : line;
}

/** The line under a launched session's name (the legacy tool's `subtitleOf`). */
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

/** A sub-agent's title without the "sub-agent · " prefix older sessions were given: the row and header already say it is one. */
export const workerTitle = (title: string): string => title.replace(/^sub-agent\s·\s*/i, '') || title;

/**
 * The rail's order with the sessions a session started (`launchedBy`) right under their launcher, marked `nested`:
 * a Workspace Master's, or any other session's. Sessions it only messaged stay where they are; a launcher that is not in
 * the list leaves its sessions where they are. Everything else keeps its order. Sub-agents (`parentId`) are not rail
 * rows at all (see `railSessions`): they live in their spawner's thread.
 */
export function nestLaunched(sessions: SessionSummary[]): Array<{ session: SessionSummary; nested: boolean }> {
  const ids = new Set(sessions.map((session) => session.id));
  const launchedUnder = new Map<string, SessionSummary[]>();
  const nested = new Set<string>();
  for (const session of sessions) {
    const by = session.launchedBy;
    if (!by || !ids.has(by) || by === session.id) continue;
    const list = launchedUnder.get(by) ?? [];
    list.push(session);
    launchedUnder.set(by, list);
    nested.add(session.id);
  }
  const out: Array<{ session: SessionSummary; nested: boolean }> = [];
  const seen = new Set<string>();
  const add = (session: SessionSummary, isNested: boolean) => {
    if (seen.has(session.id)) return;
    seen.add(session.id);
    out.push({ session, nested: isNested });
    for (const child of launchedUnder.get(session.id) ?? []) add(child, true);
  };
  for (const session of sessions) if (!nested.has(session.id)) add(session, false);
  // A launch cycle has no root: keep those where they are rather than dropping them.
  for (const session of sessions) add(session, false);
  return out;
}

/** One row of a lead's block in the rail: a session it launched. */
export interface LeadBlockRow {
  session: SessionSummary;
}

/**
 * The sub-agents of `id` that are not archived, in the order they were created: the sessions it spawned with `task`.
 * They are not rail rows: the thread draws each as a card, and "Delete history" counts them.
 */
export function subagentsOf(id: string, sessions: SessionSummary[]): SessionSummary[] {
  return sessions
    .filter((session) => session.parentId === id && session.id !== id && !session.archivedAt)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

/** What a session's sub-agents are doing right now: how many work, and how many wait for the user. */
export interface SubagentActivity { running: number; needs: number }

/**
 * The live sub-agents of every session, by spawner, for the rail's mark: only the ones working or waiting for the
 * user count, so a session whose sub-agents are all done (or failed) has no entry and its row shows nothing. Built
 * once per list, not once per row. A sub-agent that asks the user something counts under `needs`, not `running`.
 */
export function subagentActivityBySpawner(sessions: readonly SessionSummary[]): Map<string, SubagentActivity> {
  const out = new Map<string, SubagentActivity>();
  for (const session of sessions) {
    if (!session.parentId || session.parentId === session.id || session.archivedAt) continue;
    const state = launchedState(session);
    if (state !== 'running' && state !== 'needs') continue;
    const entry = out.get(session.parentId) ?? { running: 0, needs: 0 };
    if (state === 'needs') entry.needs += 1; else entry.running += 1;
    out.set(session.parentId, entry);
  }
  return out;
}

/** The OpenSpec stages in the order a change goes through them (the engine's STAGES): Propose first, Archive last. */
const STAGE_ORDER = ['Propose', 'Review', 'Open PR', 'Apply', 'Update change', 'E2E Validation', 'Code review', 'Code quality', 'Sync', 'Archive'];
const stageRank = (session: SessionSummary): number => {
  const stage = session.openspec?.stage;
  if (!stage) return STAGE_ORDER.length + 1;
  const index = STAGE_ORDER.findIndex((name) => name.toLowerCase() === stage.toLowerCase());
  return index < 0 ? STAGE_ORDER.length : index;
};

/**
 * A Change Master's sessions in OpenSpec order, so the list never reshuffles as they run: by stage, then the newest
 * run of a stage first (an older run of the same stage is history under it). Custom stages come after the built-in
 * ones, each stage together, sessions of no stage last. Ordered by when a session started, not by its activity.
 */
export function inStageOrder(sessions: SessionSummary[]): SessionSummary[] {
  const stageName = (session: SessionSummary) => (session.openspec?.stage ?? '').toLowerCase();
  return [...sessions].sort((a, b) => stageRank(a) - stageRank(b) || stageName(a).localeCompare(stageName(b)) || time(b.createdAt) - time(a.createdAt));
}

/** The rows under a lead's card, in the order the rail draws them: each session it launched (a Change Master's in stage order), at one indentation. */
export function leadBlockRows(lead: SessionSummary, sessions: SessionSummary[]): LeadBlockRow[] {
  const launchedList = launchedSessions(lead, sessions);
  const ordered = leadRole(lead) === 'change master' ? inStageOrder(launchedList) : launchedList;
  return ordered.map((session) => ({ session }));
}

/**
 * Whether a session is a Workspace Master: one opened as such (`kind`), or a work session that runs the
 * Workspace Master agent preset.
 */
export const isWorkspaceMaster = (session: Pick<SessionSummary, 'kind' | 'presetId'>): boolean =>
  session.kind === 'workspace-master' || session.presetId === 'workspace-master';

/**
 * Where "Back" goes from a session: the session that started it (`launchedBy`), or else the Workspace Master
 * that last messaged it (`messagedBy`). The Workspace Master is a navigation root and has no Back link.
 */
export function parentOf(session: SessionSummary, sessions: SessionSummary[]): { session: SessionSummary; workspaceMaster: boolean } | null {
  if (leadRole(session) === 'workspace-master') return null;
  for (const id of [session.launchedBy, session.messagedBy]) {
    if (!id || id === session.id) continue;
    const parent = sessions.find((item) => item.id === id);
    if (parent) return { session: parent, workspaceMaster: isWorkspaceMaster(parent) };
  }
  return null;
}

/** Where a session's "Back to <lead>" button goes. */
export interface LeadBack {
  session: SessionSummary;
  role: LeadRole;
  /** The click that opened the session came from this lead's session block, not from the session's own parent. */
  fromCard: boolean;
}

/**
 * The lead return control for the open session: a session-block click from a Workspace Master or Change Master always
 * keeps that lead's return (even when the session's own parent is another lead or none), so clicking any session block
 * on a lead's view lands with "Back to <lead>" like opening it from the rail. Otherwise the session's parent when it
 * is a lead; null when there is no lead to return to.
 */
export function leadBackOf(session: SessionSummary, sessions: SessionSummary[], from: SessionSummary | null): LeadBack | null {
  const fromRole = from ? leadRole(from) : null;
  if (from && fromRole) return { session: from, role: fromRole, fromCard: true };
  const parent = parentOf(session, sessions);
  const role = parent ? leadRole(parent.session) : null;
  return parent && role ? { session: parent.session, role, fromCard: false } : null;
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
  const name = lead ? (leadRole(lead) ? leadTitle(leadRole(lead)) : lead.title) : 'Workspace Master';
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
  const name = lead ? (leadRole(lead) ? leadTitle(leadRole(lead)) : lead.title) : 'Workspace Master';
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
