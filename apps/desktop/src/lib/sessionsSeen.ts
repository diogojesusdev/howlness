import type { SessionSummary } from '@howlness/protocol';

/**
 * Which sessions, and which finished turn of each, the user has read, per repo or folder, so the rail can say that a
 * session finished while nobody was looking. Kept in localStorage: a restart must not make every session look unread
 * again. Only the app decides it: the engine and the protocol know nothing about it.
 */
export type SessionsSeen = Record<string, string>;

const PREFIX = 'howlness.sessionsSeen.';

export function readSeen(scopeId: string): SessionsSeen {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFIX + scopeId) ?? '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const seen: SessionsSeen = {};
    for (const [id, at] of Object.entries(parsed)) {
      if (typeof at === 'string' && at) seen[id] = at;
    }
    return seen;
  } catch {
    return {};
  }
}

export function writeSeen(scopeId: string, seen: SessionsSeen): void {
  try {
    localStorage.setItem(PREFIX + scopeId, JSON.stringify(seen));
  } catch {
    // storage can be unavailable: the mark just comes back next time
  }
}

/**
 * The seen maps read from storage, each scope parsed once and remembered until the user writes one. Every rail row
 * used to call `readSeen` twice per render and each call parsed the whole stored map (3.7 ms of JSON.parse for 150
 * rows); the store's `sessionsSeen` only holds the scopes the user has written to in this window.
 */
export class SeenCache {
  #maps = new Map<string, SessionsSeen>();
  #read: (scopeId: string) => SessionsSeen;

  constructor(read: (scopeId: string) => SessionsSeen = readSeen) {
    this.#read = read;
  }

  get(scopeId: string): SessionsSeen {
    let seen = this.#maps.get(scopeId);
    if (!seen) {
      seen = this.#read(scopeId);
      this.#maps.set(scopeId, seen);
    }
    return seen;
  }

  set(scopeId: string, seen: SessionsSeen): void {
    this.#maps.set(scopeId, seen);
  }
}

/** When the last turn of `session` finished, in ms: 0 for one that never did (a draft, or one still running). */
const finishedAt = (session: SessionSummary): number =>
  Date.parse(session.lastTurnEndedAt ?? '') || Date.parse(session.updatedAt) || 0;

/**
 * True when the session finished a turn after the user last looked at it. A session that runs, waits for an answer,
 * failed or never finished is not unread: its own mark already says more than a "new" dot would.
 */
export function isUnread(session: SessionSummary, seen: SessionsSeen): boolean {
  if (session.state !== 'idle' || !session.lastTurnEndedAt) return false;
  return finishedAt(session) > (Date.parse(seen[session.id] ?? '') || 0);
}

/** What happened to the window, as far as whether the user is looking at the app goes. */
export type WindowActivity = 'focus' | 'blur' | 'hidden' | 'shown' | 'use';

/**
 * Whether the window counts as looked at after `activity`. The focus and blur events decide it themselves: a `focus`
 * event is never second-guessed with `document.hasFocus()`, which Electron can still answer false for the window that
 * is already in front (so the session open there stayed unread), and the click or key (`use`) that brings a window
 * forward counts too. A window shown again counts only if it has focus; anything else leaves the state as it was.
 */
export function nextAttended(attended: boolean, activity: WindowActivity, focused = false): boolean {
  if (activity === 'focus' || activity === 'use') return true;
  if (activity === 'blur' || activity === 'hidden') return false;
  if (activity === 'shown') return focused;
  return attended;
}

/** How many of `sessions` finished a turn the user has not read: what a collapsed workspace or group header announces. */
export const countUnread = (sessions: SessionSummary[], seen: SessionsSeen): number =>
  sessions.filter((session) => isUnread(session, seen)).length;

/** The seen map after the user read the session's last turn, without the sessions that no longer exist. */
export function markSeen(seen: SessionsSeen, session: SessionSummary, existing: SessionSummary[]): SessionsSeen {
  const next = alive(seen, existing);
  next[session.id] = session.lastTurnEndedAt ?? session.updatedAt;
  return next;
}

/** The seen map after the user marked a session unread again, without the sessions that no longer exist. */
export function markUnread(seen: SessionsSeen, session: SessionSummary, existing: SessionSummary[]): SessionsSeen {
  const next = alive(seen, existing);
  delete next[session.id];
  return next;
}

/** The same ids and times in both maps, so a caller can skip a write that would change nothing. */
export const sameSeen = (a: SessionsSeen, b: SessionsSeen): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, at]) => b[id] === at);

function alive(seen: SessionsSeen, existing: SessionSummary[]): SessionsSeen {
  const ids = new Set(existing.map((item) => item.id));
  const next: SessionsSeen = {};
  for (const [id, at] of Object.entries(seen)) if (ids.has(id)) next[id] = at;
  return next;
}
