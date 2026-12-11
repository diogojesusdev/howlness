import type { SessionSummary, TimelineItem } from '@howlness/protocol';
import { shortModel } from './format';
import { launchedState, type LaunchedState } from './orchestration';

/**
 * "Related sessions" under an agent response: the sessions it launched or messaged, the ones it linked with
 * `link_sessions`, and the ones its text mentions (`howlness://session/<id>` or a full session id). Pure, so it is unit-tested.
 */

export type Relation = 'launched' | 'messaged' | 'linked' | 'mentioned';

export interface RelatedRef {
  id: string;
  relation: Relation;
}

const RELATION_RANK: Record<Relation, number> = { launched: 0, messaged: 1, linked: 2, mentioned: 3 };
export const RELATION_LABEL: Record<Relation, string> = {
  launched: 'started by this session', messaged: 'messaged by this session', linked: 'linked', mentioned: 'mentioned',
};

const time = (value: string | null | undefined) => Date.parse(value ?? '') || 0;

const usable = (session: SessionSummary | undefined, self: SessionSummary): session is SessionSummary =>
  !!session && session.id !== self.id && session.scopeId === self.scopeId && !session.archivedAt && !session.parentId
  && session.kind !== 'temporary';

/** Session ids a message names: `howlness://session/<id>` links, or a known session's full id as a word. */
export function mentionedIds(text: string, known: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const match of text.matchAll(/howlness:\/\/session\/([\w-]+)/g)) out.add(match[1]!);
  for (const id of known) {
    if (id.length >= 8 && !out.has(id) && new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(text)) out.add(id);
  }
  return [...out];
}

/**
 * For each turn (the stretch after a user message), the sessions to show under its last assistant message:
 * started or messaged by `self` during the turn, plus the ones the replies mention. Ids an explicit `links` item of
 * the turn already shows are left out. Returns assistant item id → refs, best relation first.
 */
export function buildRelated(items: TimelineItem[], self: SessionSummary, sessions: SessionSummary[]): Map<string, RelatedRef[]> {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const result = new Map<string, RelatedRef[]>();
  let start = 0;
  const flush = (end: number, startAt: number, endAt: number) => {
    const turn = items.slice(start, end);
    const assistants = turn.filter((item): item is Extract<TimelineItem, { kind: 'assistant' }> => item.kind === 'assistant');
    const last = assistants.at(-1);
    if (!last) return;
    const explicit = new Set(turn.flatMap((item) => (item.kind === 'links' ? item.sessionIds : [])));
    const refs = new Map<string, Relation>();
    const add = (id: string, relation: Relation) => {
      if (explicit.has(id) || !usable(byId.get(id), self)) return;
      const current = refs.get(id);
      if (!current || RELATION_RANK[relation] < RELATION_RANK[current]) refs.set(id, relation);
    };
    for (const session of sessions) {
      if (session.launchedBy === self.id && time(session.createdAt) >= startAt && time(session.createdAt) < endAt) add(session.id, 'launched');
      if (session.messagedBy === self.id && time(session.messagedAt) >= startAt && time(session.messagedAt) < endAt) add(session.id, 'messaged');
    }
    const known = sessions.filter((session) => session.scopeId === self.scopeId && session.id !== self.id).map((session) => session.id);
    for (const assistant of assistants) for (const id of mentionedIds(assistant.text, known)) add(id, 'mentioned');
    if (refs.size) {
      result.set(last.id, [...refs].map(([id, relation]) => ({ id, relation }))
        .sort((a, b) => RELATION_RANK[a.relation] - RELATION_RANK[b.relation]));
    }
  };
  let startAt = 0;
  items.forEach((item, index) => {
    if (item.kind !== 'user') return;
    if (index > start) flush(index, startAt, time(item.at));
    start = index;
    startAt = time(item.at);
  });
  flush(items.length, startAt, Infinity);
  return result;
}

export const STATE_LABEL: Record<LaunchedState, string> = {
  needs: 'Needs you', running: 'Running', error: 'Failed', idle: 'Idle',
};

export interface RelatedInfo {
  state: LaunchedState;
  /** "Needs you", "Running", "Failed", "Stopped" or "Idle". */
  stateLabel: string;
  /** Backend and model on one line, e.g. "copilot · claude sonnet-5.5". */
  engine: string;
  /** The branch, or the OpenSpec change and stage. */
  where: string;
  progress: string;
  /** When it last did something (the caller formats it). */
  activityAt: string;
  result: string;
}

/** What a session button shows besides its title. */
export function relatedInfo(session: SessionSummary): RelatedInfo {
  const state = launchedState(session);
  const change = session.openspec;
  const where = change ? `${change.change}${change.stage ? ` · ${change.stage}` : ''}` : session.branch ?? '';
  const total = session.todosTotal ?? 0;
  return {
    state,
    stateLabel: session.state === 'interrupted' ? 'Stopped' : STATE_LABEL[state],
    engine: [session.backend === 'copilot' ? 'copilot' : session.backend ? 'openrouter' : '', session.model ? shortModel(session.model) : '']
      .filter(Boolean).join(' · '),
    where,
    progress: total > 0 ? `${session.todosDone ?? 0}/${total} todos` : '',
    activityAt: session.lastTurnEndedAt ?? session.updatedAt,
    result: state === 'idle' && session.lastResult ? session.lastResult.replace(/\s+/g, ' ').slice(0, 110) : '',
  };
}
