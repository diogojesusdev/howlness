import { isQuietReply, QUIET_REPLY, type EngineEvent, type SessionKind, type SessionSummary, type TimelineItem } from '@howlness/protocol';

/**
 * How sessions coordinate other sessions (the Workspace Master tools in
 * pi/tools.ts): The legacy tool's limits (`askServer.js`, `workspaceMasterHub.js`)
 * and the report a coordinator gets when a session it started or messaged ends
 * a turn. Core code: features add to the report through `addContributor`
 * (OpenSpec names the stage and adds the change's digest).
 */

/** The first word of a message the app sends a coordinator, so it can tell them from the user's. */
export const APP_MESSAGE_PREFIX = 'howlness:';

/** True for an app message that only tells a coordinator something happened (a report or a question), not a handoff. */
export const isAppNotification = (text: string): boolean => text.trimStart().startsWith(APP_MESSAGE_PREFIX);

/** Appended to the prompt of a notification turn, not to the text the chat shows. */
export function notificationRule(role: LeadRole | null): string {
  const asked = role === 'change master'
    ? 'If the Workspace Master asked for this work and the notification completes it, reply with a short report: the Workspace Master receives your last message. '
    : '';
  return `<notification_rule>\nThe message above is an automatic notification. The user did not write it and did not see it as a message. `
    + 'The user talks to you, not to the sessions you started, so what those sessions find reaches them only through you. '
    + 'Reply with a short briefing (what the session did or found, the evidence or uncertainty that matters, and what could happen next, such as fixing it) '
    + 'whenever the session was asked to investigate, review, diagnose or answer something, or it found something, changed something the user did not expect, failed, or needs a decision. '
    + asked
    + `Reply with exactly ${QUIET_REPLY} and nothing else only when the notification is a plain confirmation of routine work (it finished as expected and there is nothing to report or decide). `
    + 'Call suggest_next_steps before finishing; use an empty list unless your reply is for the user and offers them a useful action.\n</notification_rule>';
}
/** Sessions one turn may archive. */
export const MAX_TURN_ARCHIVES = 10;
/** Renames one turn may make. */
export const MAX_TURN_RENAMES = 10;
/** Session buttons one `link_sessions` call may show. */
export const MAX_SESSION_LINKS = 5;
/** Model, effort, mode or skill changes one turn may make to other sessions. */
export const MAX_TURN_CONFIGURES = 10;
/** wait_for_session calls one turn may make (each blocks the turn until its timeout at most). */
export const MAX_TURN_WAITS = 5;
/** How long one wait_for_session may block, by default and at most. */
export const WAIT_DEFAULT_SECONDS = 300;
export const WAIT_MAX_SECONDS = 1800;
/** Above this many seconds a wait_for_session must say why it blocks the turn; below it, a reason is optional. */
export const WAIT_REASON_SECONDS = 120;
/** Session names the coordinator gives are one short line. */
export const SESSION_NAME_MAX = 60;

export const SECOND_START = 'A session was already started in this turn, so this one was not. Start one session per turn: end your turn now '
  + 'without calling any other tool, and start the next one when the result of the first arrives.';
export const TOO_MANY_ARCHIVES = `${MAX_TURN_ARCHIVES} sessions were already archived in this turn, so these were not. End your turn now `
  + 'without calling any other tool and tell the user what is left to archive.';
export const TOO_MANY_CONFIGURES = `${MAX_TURN_CONFIGURES} sessions were already reconfigured in this turn, so this one was not. Carry on without changing more.`;
export const TOO_MANY_WAITS = `${MAX_TURN_WAITS} waits were already made in this turn, so this one was not. End your turn and say what you are waiting for; `
  + 'ask to be told with notify_me (message_session) or watch_session instead.';
export const WAIT_REASON_REQUIRED = `A wait above ${WAIT_REASON_SECONDS} s must give its reason, so this one was not made. Give it (what you need `
  + 'from that session to write this turn) or end your turn: its last message arrives as your next message, and the user can talk to you meanwhile.';
export const TOO_MANY_RENAMES = `${MAX_TURN_RENAMES} sessions were already renamed in this turn, so this one was not. Carry on without renaming more.`;

export type CoordinationAction = 'start' | 'rename' | 'archive' | 'configure' | 'wait';

/**
 * The limits a session of a multi-repo workspace does not have (ADR-0062): the user chose free coordination between
 * the repos of one workspace. Waits (they hold a turn) and reconfiguring other sessions keep theirs.
 */
export const UNLIMITED_IN_WORKSPACE: ReadonlySet<CoordinationAction> = new Set(['start', 'rename', 'archive']);

interface Counters {
  starts: number;
  renames: number;
  archives: number;
  configures: number;
  waits: number;
}

const fresh = (): Counters => ({ starts: 0, renames: 0, archives: 0, configures: 0, waits: 0 });

/** One line, cut to `max` characters. */
export const oneLine = (value: unknown, max: number): string => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/** How a wait ended: it met its condition, it timed out, or the user stopped the turn that was holding it. */
export type WaitEnd = 'met' | 'timeout' | 'stopped';

/** "0s", "45s", "3m47s", "31m02s": how long a wait held its turn. */
export function heldFor(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  return minutes ? `${minutes}m${String(total % 60).padStart(2, '0')}s` : `${total}s`;
}

/**
 * What a blocking wait did to the turn, appended to its result: the call looks free from inside the agent, so the result
 * says what it cost. A wait that bought nothing points at the path that costs nothing (its message as your next message).
 */
export function waitCost(seconds: number, end: WaitEnd = 'met'): string {
  if (end === 'timeout') {
    return `The wait ended after ${heldFor(seconds)} without an answer, so it bought nothing and nothing else ran meanwhile. `
      + 'End your turn: its last message arrives as your next message (notify_me or watch_session).';
  }
  if (end === 'stopped') {
    return `The wait was stopped after ${heldFor(seconds)}, so it bought nothing. End your turn and act on the message that arrives.`;
  }
  return Math.max(0, Math.round(seconds)) < 1
    ? 'It returned at once, so this turn was not held.'
    : `Blocked ${heldFor(seconds)} of this turn; nothing else could run meanwhile.`;
}

/**
 * One wait_for_session result: what the target met, how long the wait held the turn and what that cost, and the target's
 * last message. Built here so every end of a wait reports the cost the same way.
 */
export function waitReport(input: {
  title: string; id: string; outcome: string; state: string; last: string; seconds: number; end?: WaitEnd;
}): string {
  const quote = `Its last message:\n${input.last.split('\n').map((line) => `> ${line}`).join('\n')}`;
  return [
    `Session "${input.title}" (${input.id}) ${input.outcome}. State: ${input.state}.`,
    waitCost(input.seconds, input.end),
    quote,
  ].join('\n');
}

/**
 * The counters behind the per-turn limits; every turn starts them over. How many
 * sessions may be started or messaged in all is not limited (ADR-0108).
 */
export class CoordinationLimits {
  #counters = new Map<string, Counters>();

  /** A turn of `sessionId` starts. */
  begin(sessionId: string): void {
    this.#counters.set(sessionId, fresh());
  }

  /**
   * Claims room for an action, or returns the refusal text. Claimed before the
   * work is awaited: PI runs a message's tool calls in parallel, so two calls
   * must not both see room. `oneStartPerTurn` is the legacy tool's rule for coordinators,
   * whose started session reports back as their next message.
   */
  claim(sessionId: string, action: CoordinationAction, options: { count?: number; oneStartPerTurn?: boolean } = {}): string | null {
    const counters = this.#counters.get(sessionId) ?? fresh();
    this.#counters.set(sessionId, counters);
    const count = options.count ?? 1;
    switch (action) {
      case 'start':
        if (options.oneStartPerTurn && counters.starts >= 1) return SECOND_START;
        counters.starts += 1;
        return null;
      case 'rename':
        if (counters.renames >= MAX_TURN_RENAMES) return TOO_MANY_RENAMES;
        counters.renames += 1;
        return null;
      case 'archive':
        if (counters.archives + count > MAX_TURN_ARCHIVES) return TOO_MANY_ARCHIVES;
        counters.archives += count;
        return null;
      case 'configure':
        if (counters.configures >= MAX_TURN_CONFIGURES) return TOO_MANY_CONFIGURES;
        counters.configures += 1;
        return null;
      case 'wait':
        if (counters.waits >= MAX_TURN_WAITS) return TOO_MANY_WAITS;
        counters.waits += 1;
        return null;
    }
  }

  /** The action did not happen after all: give its room back. */
  release(sessionId: string, action: CoordinationAction, count = 1): void {
    const counters = this.#counters.get(sessionId);
    if (!counters) return;
    const down = (value: number) => Math.max(0, value - count);
    if (action === 'start') counters.starts = down(counters.starts);
    if (action === 'rename') counters.renames = down(counters.renames);
    if (action === 'archive') counters.archives = down(counters.archives);
    if (action === 'configure') counters.configures = down(counters.configures);
    if (action === 'wait') counters.waits = down(counters.waits);
  }

  forget(sessionId: string): void {
    this.#counters.delete(sessionId);
  }
}

/** A session as the rules below need it. */
export interface CoordinatedSession {
  id: string;
  scopeId: string;
  /** The multi-repo workspace the session's repo belongs to (or is), or null. */
  workspace?: string | null;
  kind: SessionKind;
  archivedAt?: string | null;
  /** True while a turn runs. */
  running: boolean;
  /** A scratch session with no repo or folder of its own, made to be thrown away. */
  temporary?: boolean;
  /** The question or approval the session waits on, or null. */
  waitingOn: string | null;
  /** The session a question was asked of instead of the user (ask_user with ask="parent"), or null. */
  waitingOnSession?: { id: string; title: string } | null;
}

/** The session that acts, for the scope rules below. */
export interface CoordinatingSession {
  id: string;
  scopeId: string;
  /** The multi-repo workspace its repo belongs to (or is), or null. */
  workspace?: string | null;
}

const NOT_HERE = 'no session with this id belongs to this repo or folder (or its multi-repo workspace)';

/** True when `target` is in `by`'s repo or folder, or in the same multi-repo workspace (ADR-0062). */
export function sameHome(by: Pick<CoordinatingSession, 'scopeId' | 'workspace'>, target: Pick<CoordinatedSession, 'scopeId' | 'workspace'>): boolean {
  if (target.scopeId === by.scopeId) return true;
  return !!by.workspace && by.workspace === target.workspace;
}

/**
 * Whether a lead's standing watch of a session's failures counts. A watch the lead asked for (watch_session, notify_me)
 * counts in any scope. The one a Workspace Master's plain message_session makes implicitly counts only in its own
 * repo, folder or multi-repo workspace: it is saved with the session, so after an engine restart it would otherwise
 * wake that lead with the text of a session of an unrelated workspace.
 */
export function failureWatchCounts(
  lead: Pick<CoordinatingSession, 'scopeId' | 'workspace'>,
  child: Pick<CoordinatedSession, 'scopeId' | 'workspace'>,
  deliberate: boolean,
): boolean {
  return deliberate || sameHome(lead, child);
}

/** Why `target` cannot take a message because it waits for an answer already (null when it does not wait). */
function waitingRefusal(target: CoordinatedSession): string | null {
  if (!target.waitingOn) return null;
  const asked = target.waitingOnSession;
  if (!asked) {
    return `that session waits for the user's answer to "${oneLine(target.waitingOn, 200)}". Only the user answers it: tell them to answer it in that session`;
  }
  return `that session waits for "${oneLine(asked.title, 80)}" (${asked.id}) to answer "${oneLine(target.waitingOn, 200)}". It asked that session instead of the user, so only that session answers it`;
}

/**
 * Why `by` may not message `target` now, or null when it may. A message is
 * not an answer to a pending question or approval. Any session
 * may message any other, in any repo or folder: the session link the app
 * copies works everywhere, and the per-request cap bounds what it can set off.
 */
export function messageRefusal(by: { id: string; scopeId: string }, target: CoordinatedSession | null): string | null {
  if (!target) return 'there is no session with this id';
  if (target.id === by.id) return 'that is this session; just answer here';
  if (target.archivedAt) return 'that session is archived. Tell the user; they can restore it from the Archived list';
  return waitingRefusal(target);
}

/**
 * Why `by` may not stop `target`'s running turn, or null when it may: a session of its own scope that is
 * working right now, and not a scratch (temporary) one. Stopping a session that waits for an answer is
 * allowed: the stop settles its question and ends the turn.
 */
export function stopRefusal(by: CoordinatingSession, target: CoordinatedSession | null): string | null {
  if (!target || !sameHome(by, target)) return NOT_HERE;
  if (target.id === by.id) return 'that is this session; you cannot stop your own turn';
  if (target.temporary) return 'it is a temporary session, made to be thrown away: leave it to finish, or archive it once it is done';
  if (target.archivedAt) return 'it is archived, so it is not running anything';
  if (!target.running) return 'it is not running a turn right now, so there is nothing to stop';
  return null;
}

/** The two lead sessions: one Workspace Master per workspace, one Change Master per OpenSpec change. */
export type LeadRole = 'workspace-master' | 'change master';

export const LEAD_KEPT = 'The Workspace Master and the Change Masters are always kept: they can never be deleted or archived, only their history can be cleared';

/** What a session leads, or null for an ordinary session. A Change Master carries the tag of its change and no stage. */
export function leadRole(session: { kind: SessionKind; openspec?: { change: string; stage: string | null } | null }): LeadRole | null {
  if (session.kind !== 'workspace-master') return null;
  if (!session.openspec) return 'workspace-master';
  return session.openspec.stage ? null : 'change master';
}

/** Where another session's message came from: the Workspace Master's own tag, or any other session's (`session`). */
export function messageOriginOf(session: { kind: SessionKind; openspec?: { change: string; stage: string | null } | null }): 'workspace-master' | 'session' {
  return leadRole(session) === 'workspace-master' ? 'workspace-master' : 'session';
}

/**
 * Makes sure a lead exists once. Callers that ask at the same time share one
 * creation, so two first messages never make two Workspace Masters.
 */
export class LeadLocks {
  #pending = new Map<string, Promise<SessionSummary>>();

  /** `find` and the registering of `make` run in one step, so nothing slips in between. */
  async ensure(key: string, find: () => SessionSummary | null, make: () => Promise<SessionSummary>): Promise<{ session: SessionSummary; created: boolean }> {
    const pending = this.#pending.get(key);
    if (pending) return { session: await pending, created: false };
    const existing = find();
    if (existing) return { session: existing, created: false };
    const creating = make();
    this.#pending.set(key, creating);
    try {
      return { session: await creating, created: true };
    } finally {
      this.#pending.delete(key);
    }
  }
}

/** Why `by` may not archive `target` (the legacy tool: never one that is running or waits for the user). */
export function archiveRefusal(by: CoordinatingSession, target: CoordinatedSession | null): string | null {
  if (!target || !sameHome(by, target)) return NOT_HERE;
  if (target.id === by.id) return 'that is this session';
  if (target.kind === 'workspace-master') return 'it is the Workspace Master or a Change Master, which are always kept';
  if (target.archivedAt) return 'it is already archived';
  if (target.waitingOn) return target.waitingOnSession ? 'it waits for another session\'s answer' : 'it waits for the user\'s answer';
  if (target.running) return 'it is working right now';
  return null;
}

/** Why `by` may not change the model, effort, mode or skills of `target` (any repo or folder, like messages). */
export function configureRefusal(by: { id: string }, target: CoordinatedSession | null): string | null {
  if (!target) return 'there is no session with this id';
  if (target.archivedAt) return 'that session is archived';
  return null;
}

/**
 * Accepts a session id or the link the app copies (`howlness://session/<id>`,
 * `howlness:session/<id>`) and returns the id, or '' when it is neither.
 */
export function sessionIdOf(value: unknown): string {
  const text = String(value ?? '').trim().replace(/^<|>$/g, '');
  const link = /^howlness:(?:\/\/)?session\/([^\s/?#]+)/i.exec(text);
  const id = link ? decodeURIComponent(link[1]!) : text;
  return /^[\w.-]{1,128}$/.test(id) ? id : '';
}

/**
 * Who waits on whom (wait_for_session), so two sessions cannot wait on each
 * other until both time out. `chain` follows the waits from `target`.
 */
export class WaitGraph {
  #waits = new Map<string, string>();

  /** Why `waiter` may not wait on `target`, or null. */
  refusal(waiterId: string, targetId: string): string | null {
    if (waiterId === targetId) return 'that is this session';
    const seen = new Set<string>([targetId]);
    let next = this.#waits.get(targetId);
    while (next && !seen.has(next)) {
      if (next === waiterId) return 'that session is waiting (directly or through others) for this one, so both would only time out. Do not wait: end your turn, or message it';
      seen.add(next);
      next = this.#waits.get(next);
    }
    return null;
  }

  add(waiterId: string, targetId: string): void {
    this.#waits.set(waiterId, targetId);
  }

  remove(waiterId: string): void {
    this.#waits.delete(waiterId);
  }

  /** The session `id` waits on, or null. */
  of(id: string): string | null {
    return this.#waits.get(id) ?? null;
  }
}

/**
 * Why `by` may not rename `target`. A session may always rename itself (that
 * is how a name keeps up with the work), and any session of its scope.
 */
export function renameRefusal(by: CoordinatingSession, target: CoordinatedSession | null): string | null {
  if (!target || !sameHome(by, target)) return NOT_HERE;
  return null;
}

// ---------- reports ----------

/** The text of the last thing a session said. */
export function lastAssistantText(items: TimelineItem[]): string {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.kind === 'assistant' && item.text.trim() && !isQuietReply(item.text)) return item.text.trim();
  }
  return '';
}

/**
 * The items of the turn that ended when the transcript had `upTo` items, read
 * again a moment later: what landed since then counts until the next user
 * message (a queued message may already have started the next turn).
 */
export function turnItems(items: TimelineItem[], upTo: number): TimelineItem[] {
  const later = items.slice(upTo);
  const next = later.findIndex((item) => item.kind === 'user');
  return [...items.slice(0, upTo), ...(next < 0 ? later : later.slice(0, next))];
}

/** What a feature adds to a report (OpenSpec: the stage, the change and its digest). */
export interface ReportContribution {
  /** Replaces "The session" at the start ("The Code review session"). */
  label?: string;
  /** Follows the session's name and id ("of change harden-auth"). */
  context?: string;
  /** Appended after the last message. */
  extra?: string;
}

export type ReportContributor = (input: { child: SessionSummary; coordinator: SessionSummary }) =>
  ReportContribution | null | undefined | Promise<ReportContribution | null | undefined>;

/** `interrupted`: the engine stopped while it worked (a crash or a restart), not the user. */
export type TurnEndReason = 'done' | 'error' | 'aborted' | 'interrupted';

const REPORT_TEXT_MAX = 2500;

/** What a coordinator hears when a session it started or messaged ends its turn. */
export function childReport(input: {
  child: SessionSummary;
  reason: TurnEndReason;
  error?: string | null;
  last: string;
} & ReportContribution): string {
  const { child } = input;
  const how = input.reason === 'done'
    ? (child.hasQuestions ? 'stopped and waits for the user\'s answer' : 'finished its turn')
    : input.reason === 'aborted' ? 'was stopped by the user'
      : input.reason === 'interrupted' ? 'was interrupted: the app stopped while it was working, so its last turn did not finish'
        : `failed: ${oneLine(input.error ?? 'unknown error', 300)}`;
  const last = input.last ? input.last.slice(0, REPORT_TEXT_MAX) + (input.last.length > REPORT_TEXT_MAX ? '…' : '') : '(it wrote no final message)';
  return [
    `${APP_MESSAGE_PREFIX} ${input.label || 'The session'} "${child.title}" (\`${child.id}\`)${input.context ? ` ${input.context}` : ''} ${how}.`,
    `Its last message:\n${last.split('\n').map((line) => `> ${line}`).join('\n')}`,
    input.extra ?? '',
  ].filter(Boolean).join('\n\n');
}

/**
 * What a session hears when one it launched asks it a question (ask_user with
 * ask="parent") instead of the user: the asking session is paused until it
 * answers, and its answer is that session's tool result.
 */
export function parentQuestion(input: {
  child: { id: string; title: string };
  question: { ref: string; question: string; context?: string; choices: string[] };
}): string {
  const { child, question } = input;
  return [
    `${APP_MESSAGE_PREFIX} The session "${oneLine(child.title, 80)}" (\`${child.id}\`) asks you to decide, and it is paused until you answer.`,
    `Question ${question.ref}: ${question.question}`,
    question.context ? `Context:\n${question.context}` : '',
    question.choices.length ? `Choices: ${question.choices.map((choice) => `"${oneLine(choice, 120)}"`).join(' / ')}` : '',
    `Answer it with answer_question (session_id "${child.id}"): what you answer is what that session reads as its tool result. `
    + 'If the decision really belongs to the user, do not invent one for them: say in your reply what they have to decide, and tell them to answer it in that session.',
  ].filter(Boolean).join('\n\n');
}

/** The tool result a launched session gets when the session that started it answers its question. */
export function sessionAnswer(by: { id: string; title: string }, answer: string): string {
  return `The session "${oneLine(by.title, 80)}" (\`${by.id}\`), which started this session, answered: ${answer}`;
}

export interface ReporterDeps {
  record(id: string): { id: string; scopeId: string; kind: SessionKind; launchedBy?: string | null; archivedAt?: string | null } | null;
  summary(id: string): SessionSummary | null;
  items(id: string): TimelineItem[];
  /** Delivers the report privately to the coordinator; `childId` is the session it is about. */
  send(coordinatorId: string, text: string, childId: string): Promise<void>;
  /** How long to wait for the final assistant item after `run.end`. */
  delayMs?: number;
  /** Leads that hear every failure of this session, whatever turn it is (watch_session, notify_me, message_session by a lead). */
  failureWatchers?(childId: string): string[];
  /** Appended to a failure report for a lead: what it can do about it (retry_session, resume_session, the cap). */
  failureExtra?(childId: string, leadId: string, reason: 'error' | 'interrupted'): string;
}

/**
 * Tells coordinators when a session they started or messaged ends a turn. An
 * Workspace Master hears every reportable turn of the sessions it launched. Any session (an
 * Workspace Master by default, others when they ask with notify_me or
 * watch_session) hears the one next turn it subscribed to, in any scope.
 */
export class CoordinatorReports {
  #deps: ReporterDeps;
  /** child id → the sessions that hear its next turn end. */
  #asked = new Map<string, Set<string>>();
  #contributors: ReportContributor[] = [];
  #endedRuns = new Set<string>();
  #reportedInterruptions = new Set<string>();

  constructor(deps: ReporterDeps) {
    this.#deps = deps;
  }

  addContributor(contributor: ReportContributor): () => void {
    this.#contributors.push(contributor);
    return () => {
      this.#contributors = this.#contributors.filter((item) => item !== contributor);
    };
  }

  /** `by` asked `target` for its next turn (message_session); its end is reported to `by` once. */
  asked(targetId: string, byId: string): void {
    const set = this.#asked.get(targetId) ?? new Set<string>();
    set.add(byId);
    this.#asked.set(targetId, set);
  }

  /** The message did not go out after all. */
  unask(targetId: string, byId: string): void {
    const set = this.#asked.get(targetId);
    if (!set) return;
    set.delete(byId);
    if (!set.size) this.#asked.delete(targetId);
  }

  /** Whether `byId` hears the next turn end of `targetId`. */
  isAsked(targetId: string, byId: string): boolean {
    return this.#asked.get(targetId)?.has(byId) ?? false;
  }

  /** Who hears about the turn of `childId` that just ended (normally consuming the one-off ask). */
  coordinatorsOf(childId: string, consumeAsk = true): string[] {
    const child = this.#deps.record(childId);
    const asked = [...(this.#asked.get(childId) ?? [])];
    if (consumeAsk) this.#asked.delete(childId);
    if (!child) return [];
    const out: string[] = [];
    const launcher = child.launchedBy ? this.#deps.record(child.launchedBy) : null;
    if (launcher && launcher.id !== childId && launcher.kind === 'workspace-master' && !launcher.archivedAt && launcher.scopeId === child.scopeId) out.push(launcher.id);
    for (const id of asked) {
      if (id === childId || out.includes(id)) continue;
      const subscriber = this.#deps.record(id);
      if (subscriber && !subscriber.archivedAt) out.push(id);
    }
    return out;
  }

  /**
   * A turn ended (`run.end`). The summary and transcript length are captured
   * now, before a queued message starts the next turn; the final text is read
   * a moment later, once the last assistant item has landed.
   */
  ended(event: Omit<Extract<EngineEvent, { type: 'run.end' }>, 'type' | 'seq' | 'at'>): void {
    const { sessionId: childId, runId, reason, quiet, error } = event;
    // Check before taking one-off subscriptions: a repeated end must not take a new turn's listener.
    if (runId) {
      const key = `${childId}:${runId}`;
      if (this.#endedRuns.has(key)) return;
      this.#endedRuns.add(key);
    }
    if (quiet && reason !== 'error') return;
    const targets = this.coordinatorsOf(childId, !quiet);
    if (reason === 'error') this.#addWatchers(childId, targets);
    this.#notify(childId, targets, reason, error ?? null);
  }

  /**
   * A session that was working when the engine stopped (a crash, a restart) came back `interrupted`: the leads that
   * launched or watch it hear it, as for any failure. No lead is told of a turn the user stopped.
   */
  interrupted(childId: string): void {
    if (this.#reportedInterruptions.has(childId)) return;
    this.#reportedInterruptions.add(childId);
    const targets: string[] = [];
    const child = this.#deps.record(childId);
    const launcher = child?.launchedBy ? this.#deps.record(child.launchedBy) : null;
    if (launcher && launcher.id !== childId && launcher.kind === 'workspace-master' && !launcher.archivedAt && launcher.scopeId === child?.scopeId) targets.push(launcher.id);
    this.#addWatchers(childId, targets);
    this.#notify(childId, targets, 'interrupted', null);
  }

  #addWatchers(childId: string, targets: string[]): void {
    for (const id of this.#deps.failureWatchers?.(childId) ?? []) {
      if (id === childId || targets.includes(id)) continue;
      const watcher = this.#deps.record(id);
      if (watcher && !watcher.archivedAt) targets.push(id);
    }
  }

  #notify(childId: string, targets: string[], reason: TurnEndReason, error: string | null): void {
    if (!targets.length) return;
    const child = this.#deps.summary(childId);
    if (!child) return;
    const upTo = this.#deps.items(childId).length;
    const timer = setTimeout(() => {
      void this.#report(child, targets, reason, error, upTo)
        .catch((failure: unknown) => console.error(`[coordination] could not report to the coordinator: ${failure instanceof Error ? failure.message : String(failure)}`));
    }, this.#deps.delayMs ?? 150);
    timer.unref?.();
  }

  async #report(child: SessionSummary, targets: string[], reason: TurnEndReason, error: string | null, upTo: number): Promise<void> {
    const last = lastAssistantText(turnItems(this.#deps.items(child.id), upTo));
    for (const id of targets) {
      const coordinator = this.#deps.summary(id);
      if (!coordinator || coordinator.archivedAt) continue;
      let added: ReportContribution = {};
      for (const contributor of this.#contributors) {
        try {
          const contribution = await contributor({ child, coordinator });
          if (contribution) added = { ...added, ...contribution };
        } catch (failure) {
          console.error(`[coordination] report contributor failed: ${failure instanceof Error ? failure.message : String(failure)}`);
        }
      }
      if (reason === 'error' || reason === 'interrupted') {
        const options = this.#deps.failureExtra?.(child.id, id, reason);
        if (options) added = { ...added, extra: [added.extra, options].filter(Boolean).join('\n\n') };
      }
      await this.#deps.send(id, childReport({ child, reason, error, last, ...added }), child.id);
    }
  }
}

// ---------- reading another session ----------

/** read_session's transcript: one item at most this long, and the whole text at most this long. */
export const READ_ITEM_MAX = 3000;
export const READ_TOTAL_MAX = 40_000;

const clipText = (value: unknown, max: number): string => {
  const text = String(value ?? '').trim();
  return text.length > max ? `${text.slice(0, max - 1)}… (cut, ${text.length} characters)` : text;
};

/** Who wrote a user item, as the transcript names it. */
export function authorOf(item: Extract<TimelineItem, { kind: 'user' }>): string {
  if (item.sender) {
    const who = `"${oneLine(item.sender.title, 80)}" (${item.sender.sessionId})`;
    return item.from === 'app' ? `howlness, about session ${who}` : `session ${who}`;
  }
  if (item.from === 'app' || item.from === 'internal') return 'howlness';
  if (item.from === 'review') return 'review';
  if (item.from === 'workspace-master' || item.from === 'session') return 'another session';
  return 'user';
}

/** One transcript item on a line or a few, or null for items that say nothing to a reader. */
export function transcriptLine(item: TimelineItem): string | null {
  switch (item.kind) {
    case 'user':
      return `${authorOf(item)}: ${clipText(item.text, READ_ITEM_MAX)}`;
    case 'assistant':
      return `assistant: ${clipText(item.text, READ_ITEM_MAX)}`;
    case 'tool': {
      const state = item.ok === false ? 'failed' : item.resultText === undefined ? 'running' : 'ok';
      const result = item.resultText ? ` → ${clipText(oneLine(item.resultText, 600), 600)}` : '';
      return `tool ${item.name}${item.title && item.title !== item.name ? ` (${oneLine(item.title, 120)})` : ''}: ${state}${result}`;
    }
    case 'question':
      return `question to the user: ${oneLine(item.question.question, 400)}${item.question.answeredAt
        ? ` → answered: ${oneLine(item.question.answer ?? '', 400)}`
        : item.question.dismissedAt ? ' → dismissed (the turn was stopped)' : ' (unanswered)'}`;
    case 'approval':
      return `approval: ${oneLine(item.approval.title, 200)} → ${item.approval.decision ?? 'pending'}`;
    case 'subagent':
      return `sub-agent ${item.name} (${item.childId}) ${item.state}${item.text ? `: ${clipText(item.text, 800)}` : ''}`;
    case 'error':
      return `error: ${clipText(item.text, 800)}`;
    case 'cancelled':
      return `cancelled message: ${clipText(item.text, 400)}`;
    case 'compaction':
      return item.rollover ? 'a fresh model context started here (the chat above is unchanged)' : 'the context was compacted';
    case 'note':
      return `app note: ${clipText(item.text, 400)}`;
    case 'config':
      return `settings changed: ${item.changes.map((change) => `${change.field} ${change.from ?? 'unset'} → ${change.to}${change.applied ? '' : ' (from the next prompt)'}`).join(', ')}`;
    default:
      return null;
  }
}

/**
 * The transcript as read_session returns it: the `limit` items before
 * `before` (default: the end), numbered so a reader can page back, cut from
 * the oldest when the text grows past READ_TOTAL_MAX.
 */
export function transcriptText(items: TimelineItem[], options: { limit: number; before?: number }): string {
  const end = Math.max(0, Math.min(items.length, options.before ?? items.length));
  let start = Math.max(0, end - Math.max(1, options.limit));
  const lines: Array<{ index: number; text: string }> = [];
  for (let index = start; index < end; index += 1) {
    const text = transcriptLine(items[index]!);
    if (text) lines.push({ index, text: `[${index}] ${text}` });
  }
  let total = lines.reduce((sum, line) => sum + line.text.length + 1, 0);
  while (lines.length > 1 && total > READ_TOTAL_MAX) {
    total -= lines.shift()!.text.length + 1;
    start = lines[0]!.index;
  }
  if (!items.length) return 'The transcript is empty.';
  const head = `Items ${start}–${Math.max(start, end - 1)} of ${items.length}`
    + (start > 0 ? `; pass before=${start} for earlier ones.` : '.');
  return [head, ...lines.map((line) => line.text)].join('\n');
}

/** How much of one item read_session returns at once. */
export const READ_FULL_MAX = 60_000;

/** One item of a transcript in full, by its index or its tool call id: what the shortened transcript leaves out. */
export function itemText(items: TimelineItem[], wanted: string, offset = 0): string {
  const key = wanted.trim();
  const byCall = items.find((item) => item.kind === 'tool' && item.callId === key);
  const item = byCall ?? (/^\d+$/.test(key) ? items[Number(key)] : undefined);
  if (!item) return `There is no item "${key}" in this transcript: use an index that part=transcript shows, or a tool call id.`;
  const full = item.kind === 'user' || item.kind === 'assistant' ? `${item.kind === 'user' ? authorOf(item) : 'assistant'}: ${item.text}`
    : item.kind === 'tool' ? `tool ${item.name} ${JSON.stringify(item.args ?? {})}\n${item.resultText ?? '(no result yet)'}`
    : transcriptLine(item) ?? '(nothing to show)';
  const part = full.slice(offset, offset + READ_FULL_MAX);
  const end = offset + part.length;
  return end < full.length ? `${part}\n… (characters ${offset} to ${end} of ${full.length}; pass offset=${end} for more)` : part || '(nothing after that offset)';
}

/** A span in the words a reader scans: 850ms, 12.3s, 4m 05s, 2h 10m. */
function span(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(Math.floor(seconds % 60)).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** How long the quiet between two items must be before diagnostics calls it a stall. */
export const STALL_MS = 60_000;

/**
 * read_session's diagnostics: what went wrong or slow in a session, worked out from its transcript, so an agent asked
 * "why did that session stall" or "what failed there" reads one short report instead of paging through the thread.
 * Failures with the first line of why, the turns (queue wait, time to first output, tool time, provider retries, engine stalls), the slowest calls, the long quiet gaps, the errors the thread shows, settings
 * that changed mid-way, and the file the whole transcript lives in for anything this does not say.
 */
export function diagnosticsText(items: TimelineItem[], context: { file?: string; state?: string; now?: number; turns?: string } = {}): string {
  if (items.length === 0) return `The transcript is empty.${context.file ? ` File: ${context.file}` : ''}`;
  const at = (item: TimelineItem) => Date.parse(item.at);
  const index = new Map(items.map((item, position) => [item, position]));
  const tools = items.filter((item): item is Extract<TimelineItem, { kind: 'tool' }> => item.kind === 'tool');
  const failed = tools.filter((tool) => tool.ok === false);
  const running = tools.filter((tool) => tool.ok === undefined && tool.resultText === undefined);
  const slowest = tools.filter((tool) => typeof tool.durationMs === 'number').sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0)).slice(0, 5);
  const errors = items.filter((item): item is Extract<TimelineItem, { kind: 'error' }> => item.kind === 'error');
  const cancelled = items.filter((item) => item.kind === 'cancelled').length;
  const compactions = items.filter((item) => item.kind === 'compaction').length;
  const prompts = items.filter((item) => item.kind === 'user').length;
  const changes = items.filter((item): item is Extract<TimelineItem, { kind: 'config' }> => item.kind === 'config');

  const gaps: Array<{ from: number; to: number; ms: number }> = [];
  for (let position = 1; position < items.length; position += 1) {
    const before = at(items[position - 1]!);
    const after = at(items[position]!);
    if (Number.isFinite(before) && Number.isFinite(after) && after - before >= STALL_MS) gaps.push({ from: position - 1, to: position, ms: after - before });
  }
  gaps.sort((a, b) => b.ms - a.ms);

  const first = at(items[0]!);
  const last = at(items[items.length - 1]!);
  const lines = [
    `Transcript: ${items.length} items, ${prompts} prompt${prompts === 1 ? '' : 's'}, ${tools.length} tool call${tools.length === 1 ? '' : 's'}${Number.isFinite(first) && Number.isFinite(last) ? `, ${span(last - first)} from the first item to the last (last at ${items[items.length - 1]!.at})` : ''}${context.state ? ` · state now: ${context.state}` : ''}.`,
    context.file ? `File (one JSON item per line, grep it for anything below): ${context.file}` : '',
    `Failed tool calls: ${failed.length}${running.length ? ` · still running or never finished: ${running.length}` : ''} · errors shown to the user: ${errors.length} · cancelled messages: ${cancelled} · compactions: ${compactions}`,
  ];
  if (failed.length) {
    lines.push('', 'Failed calls (newest last):');
    for (const tool of failed.slice(-8)) {
      const why = tool.resultText ? oneLine(tool.resultText.trim().split('\n').find((line) => line.trim()) ?? '', 200) : 'no output';
      lines.push(`- [${index.get(tool)}] ${tool.name}${tool.title && tool.title !== tool.name ? ` (${oneLine(tool.title, 100)})` : ''} at ${tool.at}: ${why}`);
    }
    if (failed.length > 8) lines.push(`  … and ${failed.length - 8} earlier`);
  }
  if (errors.length) {
    lines.push('', 'Errors shown in the thread:');
    for (const error of errors.slice(-5)) lines.push(`- [${index.get(error)}] ${error.at}: ${oneLine(error.text, 300)}`);
  }
  if (slowest.length) {
    lines.push('', 'Slowest tool calls:');
    for (const tool of slowest) lines.push(`- [${index.get(tool)}] ${tool.name}${tool.title && tool.title !== tool.name ? ` (${oneLine(tool.title, 100)})` : ''}: ${span(tool.durationMs ?? 0)}${tool.ok === false ? ' (failed)' : ''}`);
  }
  if (gaps.length) {
    lines.push('', `Quiet gaps of ${span(STALL_MS)} or more (longest first; the machine asleep, a slow model call or a wait looks like this):`);
    for (const gap of gaps.slice(0, 5)) lines.push(`- ${span(gap.ms)} between [${gap.from}] ${items[gap.from]!.kind} and [${gap.to}] ${items[gap.to]!.kind}, at ${items[gap.from]!.at}`);
  }
  if (context.now !== undefined && Number.isFinite(last) && context.state === 'running' && context.now - last >= STALL_MS) {
    lines.push('', `It says it is running but nothing has been written for ${span(context.now - last)}: it may be stuck on a slow call.`);
  }
  if (changes.length) {
    lines.push('', 'Settings changed along the way:');
    for (const change of changes.slice(-8)) lines.push(`- [${index.get(change)}] ${change.at}: ${transcriptLine(change)}`);
  }
  if (context.turns) lines.push('', context.turns);
  return lines.filter((line, position, all) => line !== '' || (position > 0 && all[position - 1] !== '')).join('\n').trim();
}

/**
 * The line the model sees before a message another session wrote, so it knows
 * the user did not write it and how to answer.
 */
export function senderNote(sender: { sessionId: string; title: string }): string {
  return `<session_sender>\n${APP_MESSAGE_PREFIX} this message comes from the session "${oneLine(sender.title, 80)}" (\`${sender.sessionId}\`), not from the user. `
    + 'Do the work it asks for as you would for the user; when you end your turn, that session is told your last message if it asked to be. '
    + 'To answer it directly, use message_session with that id.\n</session_sender>';
}
