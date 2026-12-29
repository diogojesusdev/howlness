import type { ChangeDetail, ChangeSummary, SessionSummary, StageNext } from '@howlness/protocol';
import { leadRole } from '../orchestration';
import { needsYou } from './needs';

/**
 * The All changes tab's rules: what each open change of a workspace is waiting for, from its files (`ChangeSummary`), its
 * stage buttons (`ChangeDetail`, once read) and its live sessions. Pure, so the grouping is unit-tested; the view is
 * `ChangesBoard.svelte`.
 *
 * - `needs`: a session asks the user something, wants a tool allowed, or failed;
 * - `working`: a session of the change is running and nothing waits for the user;
 * - `ready`: nothing runs and the change's next step can start;
 * - `waiting`: the next step cannot start yet (the row says why);
 * - `reading`: its stage buttons are not read yet.
 */
export type BoardGroup = 'needs' | 'working' | 'ready' | 'waiting' | 'reading';

/** In the order the tab lists them: what only the user can move comes first. */
export const BOARD_GROUPS: ReadonlyArray<{ id: BoardGroup; title: string }> = [
  { id: 'needs', title: 'Needs you' },
  { id: 'working', title: 'Working' },
  { id: 'ready', title: 'Ready for the next step' },
  { id: 'waiting', title: 'Waiting' },
  { id: 'reading', title: 'Reading' },
];

export interface BoardRow {
  /** The change id, and its name (the same for an open change). */
  id: string;
  name: string;
  title: string;
  group: BoardGroup;
  /** One line: what it waits for, what runs, or what comes next. */
  line: string;
  tone: 'needs' | 'error' | 'running' | '';
  /** `5/9` while its tasks are open. */
  tasks: string;
  /** The session the row is about: the one asking, else the failed one, else the one running. */
  session: SessionSummary | null;
  /** Every running session of the change, the ones waiting for the user included. */
  live: SessionSummary[];
  next: StageNext | null;
  /** The change has its own checkout of the specs repo (ADR-0074). */
  ownFolder?: boolean;
}

/** What a session is called in a row: its stage, else the lead's role, else its title. */
export const sessionLabel = (session: SessionSummary): string =>
  session.openspec?.stage ?? (leadRole(session) ? 'Change Master' : session.title || 'A session');

const time = (session: SessionSummary): number => Date.parse(session.updatedAt) || 0;
const isLive = (session: SessionSummary): boolean => !session.archivedAt && (needsYou(session) || session.state === 'running');

/** A turn the engine lost (a restart or a crash): interrupted, and nobody stopped it. */
const lost = (session: SessionSummary): boolean => session.state === 'interrupted' && !session.stoppedBy;

/**
 * The session whose failure still stands: the newest stage run, or the newest turn of the lead. An older run that a later
 * one replaced does not count, but the Change Master talking after a stage failed replaces nothing.
 */
function failedSession(sessions: SessionSummary[]): SessionSummary | null {
  const ended = sessions.filter((session) => !session.archivedAt && !session.parentId && (!!session.lastTurnEndedAt || lost(session)))
    .sort((a, b) => time(b) - time(a));
  const newest = [ended.find((session) => !leadRole(session)), ended.find((session) => leadRole(session))];
  return newest.find((session) => session && (session.state === 'error' || lost(session))) ?? null;
}

function askLine(session: SessionSummary, others: number): string {
  const what = session.awaitsApproval ? 'asks to use a tool' : 'asks you a question';
  return `${sessionLabel(session)} ${what}${others > 0 ? `, and ${others} more` : ''}`;
}

/** One change's row. `sessions` are the change's own (sub-agents of its sessions included). */
export function boardRow(summary: ChangeSummary, detail: ChangeDetail | null, sessions: SessionSummary[], detailError?: string): BoardRow {
  const live = sessions.filter(isLive);
  // A question for another session is that session's to answer.
  const asking = live.filter((session) => needsYou(session) && !session.questionFor);
  const failed = failedSession(sessions);
  const open = !!summary.tasks && summary.tasks.total > 0 && summary.tasks.done < summary.tasks.total;
  const base = {
    id: summary.id, name: summary.name, title: summary.title,
    tasks: open ? `${summary.tasks!.done}/${summary.tasks!.total}` : '', live, next: detail?.next ?? null,
    ...(summary.folder ? { ownFolder: true } : {}),
  };
  if (asking[0]) return { ...base, group: 'needs', session: asking[0], line: askLine(asking[0], asking.length - 1), tone: 'needs' };
  if (live[0]) {
    const names = [...new Set(live.filter((session) => !session.parentId).map(sessionLabel))];
    return { ...base, group: 'working', session: live[0], line: `${(names.length ? names : [sessionLabel(live[0])]).join(', ')} working`, tone: 'running' };
  }
  if (failed) return { ...base, group: 'needs', session: failed, line: `${sessionLabel(failed)} ${lost(failed) ? 'was cut off: resume it' : 'failed'}`, tone: 'error' };
  if (!detail) return detailError !== undefined
    ? { ...base, group: 'waiting', session: null, line: `Could not read progress: ${detailError}`, tone: 'error' }
    : { ...base, group: 'reading', session: null, line: summary.label, tone: '' };
  const next = detail.next;
  if (!next) return { ...base, group: 'waiting', session: null, line: 'Nothing left to start', tone: '' };
  if (!next.enabled) return { ...base, group: 'waiting', session: null, line: `${next.text}: ${next.waitText ?? 'not available yet'}`, tone: '' };
  // A review that does not pass can move on by itself, but it is news: the plan was sent back.
  const sentBack = next.name === 'Review' && !!detail.review && !detail.review.passed;
  return {
    ...base, group: 'ready', session: null, tone: sentBack ? 'needs' : '',
    line: next.checks && next.checks.length > 1 ? `${next.text}: ${next.checks.join(', ')}` : next.text,
  };
}

/** The rows by group, in the tab's order, empty groups left out; inside one, the order the changes came in (newest first). */
export function boardGroups(rows: BoardRow[]): Array<{ id: BoardGroup; title: string; rows: BoardRow[] }> {
  return BOARD_GROUPS.map((group) => ({ ...group, rows: rows.filter((row) => row.group === group.id) })).filter((group) => group.rows.length > 0);
}

/** Runs `task` over `items`, at most `width` at once: a change's detail spawns git, so a big store is read a few at a time. */
export async function eachLimited<T>(items: readonly T[], width: number, task: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(width, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await task(item);
  }));
}
