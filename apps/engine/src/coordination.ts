import type { SessionKind, SessionSummary, TimelineItem } from '@howlness/protocol';

/**
 * How sessions coordinate other sessions (the orchestrator tools in
 * pi/tools.ts): MAI Workstation's limits (`askServer.js`, `orchestratorHub.js`)
 * and the report a coordinator gets when a session it started or messaged ends
 * a turn. Core code: features add to the report through `addContributor`
 * (OpenSpec names the stage and adds the change's digest).
 */

/** The first word of a message the app sends a coordinator, so it can tell them from the user's. */
export const APP_MESSAGE_PREFIX = 'howlness:';
/** Sessions started or messaged per user message; the user's next message starts over. */
export const MAX_COORDINATED_SESSIONS = 3;
/** Messages one turn may send. */
export const MAX_TURN_MESSAGES = 3;
/** Sessions one turn may archive. */
export const MAX_TURN_ARCHIVES = 10;
/** Renames one turn may make. */
export const MAX_TURN_RENAMES = 10;
/** Session buttons one `link_sessions` call may show. */
export const MAX_SESSION_LINKS = 5;
/** Session names the coordinator gives are one short line. */
export const SESSION_NAME_MAX = 60;

export const SECOND_START = 'A session was already started in this turn, so this one was not. Start one session per turn: end your turn now '
  + 'without calling any other tool, and start the next one when the result of the first arrives.';
export const COORDINATION_LIMIT = `The limit of ${MAX_COORDINATED_SESSIONS} sessions started or messaged per user message was reached, so this `
  + 'was not done. Tell the user what is done and what is left; their next message continues with a fresh limit.';
export const TOO_MANY_MESSAGES = `${MAX_TURN_MESSAGES} messages were already sent in this turn, so this one was not. End your turn now without `
  + 'calling any other tool; send it when you get the next message.';
export const TOO_MANY_ARCHIVES = `${MAX_TURN_ARCHIVES} sessions were already archived in this turn, so these were not. End your turn now `
  + 'without calling any other tool and tell the user what is left to archive.';
export const TOO_MANY_RENAMES = `${MAX_TURN_RENAMES} sessions were already renamed in this turn, so this one was not. Carry on without renaming more.`;

export type CoordinationAction = 'start' | 'stage' | 'message' | 'rename' | 'archive';

interface Counters {
  starts: number;
  messages: number;
  renames: number;
  archives: number;
  /** Started or messaged since the user's last message (MAI's "coordination"). */
  coordinated: number;
}

const fresh = (coordinated = 0): Counters => ({ starts: 0, messages: 0, renames: 0, archives: 0, coordinated });

/** One line, cut to `max` characters. */
export const oneLine = (value: unknown, max: number): string => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/**
 * The counters behind the limits. A turn resets the per-turn ones; only a turn
 * the user asked for resets the per-request one, so the app's reports cannot
 * keep a coordinator going on their own.
 */
export class CoordinationLimits {
  #counters = new Map<string, Counters>();

  /** A turn of `sessionId` starts; `byUser` when the user (not the app or another session) sent its message. */
  begin(sessionId: string, byUser: boolean): void {
    const previous = this.#counters.get(sessionId);
    this.#counters.set(sessionId, fresh(byUser ? 0 : previous?.coordinated ?? 0));
  }

  /**
   * Claims room for an action, or returns the refusal text. Claimed before the
   * work is awaited: PI runs a message's tool calls in parallel, so two calls
   * must not both see room. `oneStartPerTurn` is MAI's rule for coordinators,
   * whose started session reports back as their next message.
   */
  claim(sessionId: string, action: CoordinationAction, options: { count?: number; oneStartPerTurn?: boolean } = {}): string | null {
    const counters = this.#counters.get(sessionId) ?? fresh();
    this.#counters.set(sessionId, counters);
    const count = options.count ?? 1;
    switch (action) {
      case 'start':
        if (options.oneStartPerTurn && counters.starts >= 1) return SECOND_START;
        if (counters.coordinated >= MAX_COORDINATED_SESSIONS) return COORDINATION_LIMIT;
        counters.starts += 1;
        counters.coordinated += 1;
        return null;
      case 'stage':
        if (counters.coordinated >= MAX_COORDINATED_SESSIONS) return COORDINATION_LIMIT;
        counters.coordinated += 1;
        return null;
      case 'message':
        if (counters.messages >= MAX_TURN_MESSAGES) return TOO_MANY_MESSAGES;
        if (counters.coordinated >= MAX_COORDINATED_SESSIONS) return COORDINATION_LIMIT;
        counters.messages += 1;
        counters.coordinated += 1;
        return null;
      case 'rename':
        if (counters.renames >= MAX_TURN_RENAMES) return TOO_MANY_RENAMES;
        counters.renames += 1;
        return null;
      case 'archive':
        if (counters.archives + count > MAX_TURN_ARCHIVES) return TOO_MANY_ARCHIVES;
        counters.archives += count;
        return null;
    }
  }

  /** The action did not happen after all: give its room back. */
  release(sessionId: string, action: CoordinationAction, count = 1): void {
    const counters = this.#counters.get(sessionId);
    if (!counters) return;
    const down = (value: number) => Math.max(0, value - count);
    if (action === 'start') counters.starts = down(counters.starts);
    if (action === 'message') counters.messages = down(counters.messages);
    if (action === 'rename') counters.renames = down(counters.renames);
    if (action === 'archive') counters.archives = down(counters.archives);
    if (action === 'start' || action === 'stage' || action === 'message') counters.coordinated = down(counters.coordinated);
  }

  forget(sessionId: string): void {
    this.#counters.delete(sessionId);
  }
}

/** A session as the rules below need it. */
export interface CoordinatedSession {
  id: string;
  scopeId: string;
  kind: SessionKind;
  archivedAt?: string | null;
  /** True while a turn runs. */
  running: boolean;
  /** The question or approval the session waits on, or null. */
  waitingOn: string | null;
}

/**
 * Why `by` may not message `target` now, or null when it may (MAI's rules:
 * never a session that waits for the user's answer or is working).
 */
export function messageRefusal(by: { id: string; scopeId: string }, target: CoordinatedSession | null): string | null {
  if (!target || target.scopeId !== by.scopeId) return 'no session with this id belongs to this repo or folder';
  if (target.id === by.id) return 'that is this session; just answer here';
  if (target.archivedAt) return 'that session is archived. Tell the user; they can restore it from the Archived list';
  if (target.waitingOn) {
    return `that session waits for the user's answer to "${oneLine(target.waitingOn, 200)}". Only the user answers it: tell them to answer it in that session`;
  }
  if (target.running) return 'that session is working right now. Wait for its result before you send it a message, or tell the user';
  return null;
}

/** Why `by` may not archive `target` (MAI: never one that is running or waits for the user). */
export function archiveRefusal(by: { id: string; scopeId: string }, target: CoordinatedSession | null): string | null {
  if (!target || target.scopeId !== by.scopeId) return 'no session with this id belongs to this repo or folder';
  if (target.id === by.id) return 'that is this session';
  if (target.archivedAt) return 'it is already archived';
  if (target.waitingOn) return 'it waits for the user\'s answer';
  if (target.running) return 'it is working right now';
  return null;
}

/** Why `by` may not rename `target`. */
export function renameRefusal(by: { id: string; scopeId: string }, target: CoordinatedSession | null): string | null {
  if (!target || target.scopeId !== by.scopeId) return 'no session with this id belongs to this repo or folder';
  if (target.id === by.id) return 'that is this session';
  return null;
}

// ---------- reports ----------

/** The text of the last thing a session said. */
export function lastAssistantText(items: TimelineItem[]): string {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.kind === 'assistant' && item.text.trim()) return item.text.trim();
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

export type TurnEndReason = 'done' | 'error' | 'aborted';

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
    : input.reason === 'aborted' ? 'was stopped by the user' : `failed: ${oneLine(input.error ?? 'unknown error', 300)}`;
  const last = input.last ? input.last.slice(0, REPORT_TEXT_MAX) + (input.last.length > REPORT_TEXT_MAX ? '…' : '') : '(it wrote no final message)';
  return [
    `${APP_MESSAGE_PREFIX} ${input.label || 'The session'} "${child.title}" (\`${child.id}\`)${input.context ? ` ${input.context}` : ''} ${how}.`,
    `Its last message:\n${last.split('\n').map((line) => `> ${line}`).join('\n')}`,
    input.extra ?? '',
  ].filter(Boolean).join('\n\n');
}

export interface ReporterDeps {
  record(id: string): { id: string; scopeId: string; kind: SessionKind; launchedBy?: string | null; archivedAt?: string | null } | null;
  summary(id: string): SessionSummary | null;
  items(id: string): TimelineItem[];
  /** Sends the report to the coordinator (queued when it works). */
  send(coordinatorId: string, text: string): Promise<void>;
  /** How long to wait for the final assistant item after `run.end`. */
  delayMs?: number;
}

/**
 * Tells coordinators when a session they started or messaged ends a turn. A
 * coordinator is an orchestrator session: it hears every turn of the sessions
 * it launched, and the one turn it asked for with message_session.
 */
export class CoordinatorReports {
  #deps: ReporterDeps;
  #asked = new Map<string, string>();
  #contributors: ReportContributor[] = [];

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
    this.#asked.set(targetId, byId);
  }

  /** The message did not go out after all. */
  unask(targetId: string, byId: string): void {
    if (this.#asked.get(targetId) === byId) this.#asked.delete(targetId);
  }

  /** Who hears about the turn of `childId` that just ended (and forgets the one-off ask). */
  coordinatorsOf(childId: string): string[] {
    const child = this.#deps.record(childId);
    const asked = this.#asked.get(childId) ?? null;
    this.#asked.delete(childId);
    if (!child) return [];
    const out: string[] = [];
    for (const id of [child.launchedBy ?? null, asked]) {
      if (!id || id === childId || out.includes(id)) continue;
      const coordinator = this.#deps.record(id);
      if (coordinator && coordinator.kind === 'orchestrator' && !coordinator.archivedAt && coordinator.scopeId === child.scopeId) out.push(id);
    }
    return out;
  }

  /**
   * A turn ended (`run.end`). The summary and transcript length are captured
   * now, before a queued message starts the next turn; the final text is read
   * a moment later, once the last assistant item has landed.
   */
  ended(childId: string, reason: TurnEndReason, error: string | null): void {
    const targets = this.coordinatorsOf(childId);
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
      await this.#deps.send(id, childReport({ child, reason, error, last, ...added }));
    }
  }
}
