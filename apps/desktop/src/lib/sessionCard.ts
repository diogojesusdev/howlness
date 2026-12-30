import type { SessionSummary } from '@howlness/protocol';
import { fmtUsd, shortModel, totalUsd } from './format';

/**
 * The fields of the small card a `howlness:session/<id>` link shows on hover: what the session is, what it is doing,
 * what it works with and how long ago it last changed. Everything is already in the client (`store.app.sessions`), so
 * a hover costs no request. Pure, so the fields are unit-tested and the card only draws them.
 */
export interface SessionCardFacts {
  /** The one emoji the session is shown with, when it has one. */
  emoji: string;
  title: string;
  /** `Running`, `Idle`, `Needs your answer`, `Error`, `Stopped`, `Interrupted` or `Archived`. */
  state: string;
  /** The colour the state takes: calm while it works, a warning while it waits or was stopped, bad when it failed. */
  tone: 'ok' | 'warn' | 'bad' | '';
  /** `mock-coder · high`: the model and the effort it thinks with. */
  model: string;
  /** The agent preset's name, when it has one. */
  preset: string;
  /** The branch or worktree it works in, as the session names it. */
  place: string;
  /** The workspace it belongs to: the scope's label. */
  workspace: string;
  /** `spent $0.0009`, only once it spent something. */
  cost: string;
  /** `2/5 todos`, only when it has a plan. */
  todos: string;
  /** `last changed 5m ago`: when it last changed, as a sentence fragment for the hover card. */
  changed: string;
}

/**
 * A turn the user stopped on purpose is a stop, not a crash: the engine marks it `stoppedBy: 'user'`, while an
 * interrupted session without that mark lost its turn to a restart. Archived wins over both: it is what the reader
 * needs to know about it now.
 */
function stateOf(session: SessionSummary): { state: string; tone: SessionCardFacts['tone'] } {
  if (session.archivedAt) return { state: 'Archived', tone: '' };
  if (session.state === 'needs' || (session.hasQuestions && session.state === 'running')) return { state: 'Needs your answer', tone: 'warn' };
  if (session.state === 'running') return { state: 'Running', tone: 'ok' };
  if (session.state === 'error') return { state: 'Error', tone: 'bad' };
  if (session.state === 'interrupted') return { state: session.stoppedBy === 'user' ? 'Stopped' : 'Interrupted', tone: 'warn' };
  return { state: 'Idle', tone: '' };
}

/** How long ago the session last changed, compact for the rail cards: `now`, `5m`, `3h`, `2d`. */
export function cardAge(iso: string | null | undefined, now: number = Date.now()): string {
  const at = Date.parse(iso ?? '');
  if (!Number.isFinite(at)) return '';
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / (24 * 60))}d`;
}

/** The same age inside a sentence or fact list: `just now`, `5m ago`, `3h ago`, `2d ago`. */
export function cardAgeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  const age = cardAge(iso, now);
  if (!age) return '';
  return age === 'now' ? 'just now' : `${age} ago`;
}

export function sessionCardFacts(
  session: SessionSummary,
  options: { workspace?: string | null; now?: number } = {},
): SessionCardFacts {
  const { state, tone } = stateOf(session);
  const model = session.model ? shortModel(session.model) : '';
  const total = session.todosTotal ?? 0;
  const ago = cardAgeAgo(session.updatedAt, options.now);
  return {
    emoji: session.emoji ?? '',
    title: session.title || 'Untitled session',
    state,
    tone,
    model: [model, session.thinking].filter(Boolean).join(' · '),
    preset: session.presetName ?? '',
    place: session.branch || session.worktree || '',
    workspace: options.workspace ?? session.cwd,
    cost: totalUsd(session.costUsd, session.credits) > 0 ? `spent ${fmtUsd(totalUsd(session.costUsd, session.credits))}` : '',
    todos: total > 0 ? `${session.todosDone ?? 0}/${total} todos` : '',
    changed: ago ? `last changed ${ago}` : '',
  };
}
