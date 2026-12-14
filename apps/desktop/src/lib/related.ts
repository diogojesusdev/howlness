import type { SessionSummary, TimelineItem } from '@howlness/protocol';
import { launchedState, type LaunchedState } from './orchestration';

/**
 * "Related sessions" under an agent response: the sessions it launched or messaged, the ones it linked with
 * `link_sessions`, and the ones its text mentions (`howlness:session/<id>` or a full session id). The card belongs to
 * the turn's last reply, so a density that hides process rows still shows how to reach the session. Pure, so it is
 * unit-tested.
 */

export type Relation = 'launched' | 'messaged' | 'linked' | 'followed' | 'mentioned';

export interface RelatedRef {
  id: string;
  relation: Relation;
}

const RELATION_RANK: Record<Relation, number> = { launched: 0, messaged: 1, linked: 2, followed: 3, mentioned: 4 };
export const RELATION_LABEL: Record<Relation, string> = {
  launched: 'started by this session', messaged: 'messaged by this session', linked: 'linked', followed: 'followed by this session',
  mentioned: 'mentioned',
};

/**
 * Key of the related card for a turn that is still going (or stopped) after its last reply: the card is drawn at the
 * bottom of the conversation instead of under a reply that more work already followed.
 */
export const LIVE_TURN = 'live-turn';

/** The session tools whose call names other sessions, and what the card under the call says about them. */
const SESSION_TOOLS: Record<string, { note: string; relation: Relation }> = {
  start_session: { note: 'Started', relation: 'launched' },
  message_session: { note: 'Messaged', relation: 'messaged' },
  wait_for_session: { note: 'Waiting on', relation: 'followed' },
  watch_session: { note: 'Watching', relation: 'followed' },
  read_session: { note: 'Read', relation: 'followed' },
  read_session_artifacts: { note: 'Read artifacts of', relation: 'followed' },
  configure_session: { note: 'Configured', relation: 'followed' },
  rename_session: { note: 'Renamed', relation: 'followed' },
  archive_sessions: { note: 'Archived', relation: 'followed' },
};
const SESSION_TOOL_NAME = new RegExp(`(?:^|__|-|\\.)(${Object.keys(SESSION_TOOLS).join('|')})$`);
const idOfRef = (value: unknown) => {
  const raw = String(value ?? '').trim();
  return raw.match(/howlness:(?:\/\/)?session\/([\w-]+)/)?.[1] ?? raw;
};

export interface ToolSessions {
  /** What the card under the call says: "Waiting on", "Started"… */
  note: string;
  relation: Relation;
  ids: string[];
}

/**
 * The sessions a session tool call names: its `session_id` / `session_ids`, and for `start_session` the id its result
 * reports. Null for any other tool (and for `rename_session` on this session, which names none). Works for the
 * Copilot backend too, whose tool names carry a server prefix.
 */
export function toolSessions(item: Extract<TimelineItem, { kind: 'tool' }>): ToolSessions | null {
  const tool = item.name.match(SESSION_TOOL_NAME)?.[1];
  if (!tool) return null;
  const args = (item.args && typeof item.args === 'object' ? item.args : {}) as Record<string, unknown>;
  const ids = new Set<string>();
  if (args.session_id !== undefined) ids.add(idOfRef(args.session_id));
  if (Array.isArray(args.session_ids)) for (const id of args.session_ids) ids.add(idOfRef(id));
  if (tool === 'start_session') {
    const started = item.resultText?.match(/Started session ([\w-]+)/)?.[1];
    if (started) ids.add(started);
  }
  ids.delete('');
  return ids.size ? { ...SESSION_TOOLS[tool]!, ids: [...ids] } : null;
}

const time = (value: string | null | undefined) => Date.parse(value ?? '') || 0;

const usable = (session: SessionSummary | undefined, self: SessionSummary): session is SessionSummary =>
  !!session && session.id !== self.id && session.scopeId === self.scopeId && !session.archivedAt && !session.parentId
  && session.kind !== 'temporary';

/** Session ids a message names: `howlness:session/<id>` links (or the older `howlness://session/<id>`), or a known session's full id as a word. */
export function mentionedIds(text: string, known: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const match of text.matchAll(/howlness:(?:\/\/)?session\/([\w-]+)/g)) out.add(match[1]!);
  for (const id of known) {
    if (id.length >= 8 && !out.has(id) && new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(text)) out.add(id);
  }
  return [...out];
}

/**
 * The session ids a reply names, kept by the identity of the item. `buildRelated` runs again for every appended item,
 * and scraping every earlier reply again (a compiled regex for each known id) was most of what a streamed line cost;
 * items never change once they are in the timeline. The known ids are part of the entry, so a session that appears
 * later still counts.
 */
const mentionScan = new WeakMap<TimelineItem, { known: string; ids: string[] }>();

/**
 * For each turn (the stretch after a user message), the sessions to show under its last assistant message:
 * started or messaged by `self` during the turn, the ones a `links` item or a session tool call of the turn names,
 * plus the ones the replies mention. Returns assistant item id → refs, best relation first. The last turn's card is
 * keyed `LIVE_TURN` instead while it has no reply yet, or tool calls or thinking came after its last reply: the turn
 * is still working (waiting on sessions, say), and the card belongs at the bottom, not above that later work.
 */
export function buildRelated(items: TimelineItem[], self: SessionSummary, sessions: SessionSummary[]): Map<string, RelatedRef[]> {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  const result = new Map<string, RelatedRef[]>();
  const known = sessions.filter((session) => session.scopeId === self.scopeId && session.id !== self.id).map((session) => session.id);
  const knownKey = known.join('\u0000');
  const mentionedBy = (item: TimelineItem, text: string): string[] => {
    const cached = mentionScan.get(item);
    if (cached && cached.known === knownKey) return cached.ids;
    const ids = mentionedIds(text, known);
    mentionScan.set(item, { known: knownKey, ids });
    return ids;
  };
  let start = 0;
  const flush = (end: number, startAt: number, endAt: number, isLast: boolean) => {
    const turn = items.slice(start, end);
    const assistants = turn.filter((item): item is Extract<TimelineItem, { kind: 'assistant' }> => item.kind === 'assistant');
    const last = assistants.at(-1);
    const workAfter = last ? turn.slice(turn.indexOf(last) + 1).some((item) => item.kind === 'tool' || item.kind === 'thinking') : true;
    const key = isLast && workAfter ? LIVE_TURN : last?.id;
    if (!key) return;
    const refs = new Map<string, Relation>();
    const add = (id: string, relation: Relation) => {
      if (!usable(byId.get(id), self)) return;
      const current = refs.get(id);
      if (!current || RELATION_RANK[relation] < RELATION_RANK[current]) refs.set(id, relation);
    };
    for (const item of turn) {
      if (item.kind === 'links') for (const id of item.sessionIds) add(id, 'linked');
      if (item.kind === 'tool') {
        const touched = toolSessions(item);
        if (touched) for (const id of touched.ids) add(id, touched.relation);
      }
    }
    for (const session of sessions) {
      if (session.launchedBy === self.id && time(session.createdAt) >= startAt && time(session.createdAt) < endAt) add(session.id, 'launched');
      if (session.messagedBy === self.id && time(session.messagedAt) >= startAt && time(session.messagedAt) < endAt) add(session.id, 'messaged');
    }
    for (const assistant of assistants) for (const id of mentionedBy(assistant, assistant.text)) add(id, 'mentioned');
    if (refs.size) {
      result.set(key, [...refs].map(([id, relation]) => ({ id, relation }))
        .sort((a, b) => RELATION_RANK[a.relation] - RELATION_RANK[b.relation]));
    }
  };
  let startAt = 0;
  items.forEach((item, index) => {
    if (item.kind !== 'user') return;
    if (index > start) flush(index, startAt, time(item.at), false);
    start = index;
    startAt = time(item.at);
  });
  flush(items.length, startAt, Infinity, true);
  return result;
}

/**
 * The `links` items a later assistant reply of the same turn covers: that reply's related card already names their
 * sessions, so the row itself is not drawn a second time. A `links` item with no reply after it (the turn is still
 * running, or it stopped before answering) keeps its own row.
 */
export function linksUnderReply(items: readonly TimelineItem[]): Set<string> {
  const covered = new Set<string>();
  items.forEach((item, index) => {
    if (item.kind !== 'links') return;
    for (let next = index + 1; next < items.length; next += 1) {
      const later = items[next];
      if (!later || later.kind === 'user') return;
      if (later.kind === 'assistant') {
        covered.add(item.id);
        return;
      }
    }
  });
  return covered;
}

export const STATE_LABEL: Record<LaunchedState, string> = {
  needs: 'Needs you', running: 'Running', error: 'Failed', idle: 'Idle',
};

export interface RelatedInfo {
  state: LaunchedState;
  /** "Needs you", "Running", "Failed", "Stopped" or "Idle". */
  stateLabel: string;
  /** The OpenSpec change and stage, when the session works on one. */
  where: string;
  /** The OpenSpec stage, shown as a tag on the button. */
  stage: string;
  progress: string;
  /** When it last did something (the caller formats it). */
  activityAt: string;
}

/** What a session button shows besides its title. */
export function relatedInfo(session: SessionSummary): RelatedInfo {
  const state = launchedState(session);
  const change = session.openspec;
  const where = change ? `${change.change}${change.stage ? ` · ${change.stage}` : ''}` : '';
  const total = session.todosTotal ?? 0;
  return {
    state,
    stateLabel: session.state === 'interrupted' ? 'Stopped' : STATE_LABEL[state],
    where,
    stage: change?.stage ?? '',
    progress: total > 0 ? `${session.todosDone ?? 0}/${total} todos` : '',
    activityAt: session.lastTurnEndedAt ?? session.updatedAt,
  };
}
