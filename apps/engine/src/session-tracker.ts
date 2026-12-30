/**
 * Sessions Tracker (ADR-0111, docs/SESSION-TRACKER.md): a cheap background helper that groups the active sessions
 * across workspaces into goals and shows that map at the top of Ctrl+P.
 *
 * The engine keeps the map: deterministic anchors are formed first (one OpenSpec change, one Jira item / PR review
 * group, one Workspace Master request), then one model call names the goals and clusters the remaining sessions. The
 * answer is validated before it is stored and every failure leaves the last good grouping (or the structural
 * fallback) in place. The tracker is invisible: it never appears as a session list entry and never changes a session.
 */
import type {
  BackendId,
  EngineEvent,
  GoalStatus,
  SessionState,
  SessionTrackerGoal,
  SessionTrackerState,
  SessionTrackerSubgroup,
  Settings,
} from '@howlness/protocol';
import { backendSessionTracker } from '@howlness/protocol';
import type { EventInput } from './ws.js';
import { readJson, writeJson } from './store.js';

/** How long a session counts as active after its last real activity (created, messaged, turn ended). */
export const TRACKER_WINDOW_MS = 4 * 60 * 60 * 1000;
/** Quiet time after a tracked session changes before the tracker asks the model again. */
export const TRACKER_DEBOUNCE_MS = 45_000;
/** A grouping older than this is refreshed when Ctrl+P opens. */
export const TRACKER_STALE_MS = 15 * 60 * 1000;
/** One PI completion with no tools takes a few seconds; a hung provider must not hold the grouping. */
export const TRACKER_TIMEOUT_PI_MS = 15_000;
/** A Copilot hidden session has to start its ACP run first. */
export const TRACKER_TIMEOUT_COPILOT_MS = 30_000;
/** Goal descriptions are short phrases; these cut whatever the model sends back. */
export const TRACKER_MAX_LABEL = 60;
export const TRACKER_MAX_SUBGROUP = 40;

/**
 * The tracker's system prompt. The marker in the first line also lets the mock provider recognise the call in
 * `dev:fake` and tests without parsing anything else.
 */
export const TRACKER_SYSTEM_PROMPT = [
  'You are the Sessions Tracker for howlness. You keep a short map of what the active sessions are working on.',
  'You see only short facts about the sessions, never their conversation. Return ONLY a JSON object, no prose, with this shape:',
  '{"goals":[{"label":"Short goal phrase","subgroups":[{"label":"Subgroup phrase","sessionIds":["<id>"]}],"sessionIds":["<id>"]}]}',
  'Rules:',
  '- Sessions that share an anchor id MUST stay together in the same top-level goal; you may split them into subgroups inside it and put the remaining sessions of that goal beside them. A session may appear in only one goal (and in at most one subgroup).',
  '- Cluster the remaining sessions by what they are working on; a shared workspace alone does not make two unrelated tasks one goal, split them or nest them as subgroups.',
  '- A session with nothing in common with any other gets its own one-session goal.',
  '- Every session id in the input must appear in exactly one goal. Never invent session ids.',
  '- Labels are short sentence-case phrases of about 3 to 8 words, at most 60 characters; subgroup labels are at most 40 characters.',
  '- Update the previous grouping only where the facts changed: keep a previous goal label and subgroup label when the sessions still fit it.',
  '- Order goals with the ones needing the user first, then working ones, then the rest.',
].join('\n');

export type TrackerLeadRole = 'workspace-master' | 'change master' | null;
export type TrackerPhase = 'needs' | 'working' | 'failed' | 'interrupted' | 'done';

/** The short facts the tracker sees of one visible session; never its conversation. */
export interface TrackerSessionFact {
  id: string;
  title: string;
  emoji?: string | null;
  scopeId: string;
  workspace: string;
  repo?: string | null;
  /** The multi-repo workspace this repo or folder belongs to, when it is a member of one. */
  multiRepo?: string | null;
  backend: BackendId;
  state: SessionState;
  createdAt: string;
  updatedAt: string;
  lastTurnEndedAt?: string | null;
  messagedAt?: string | null;
  requestAt?: string | null;
  lastResult?: string | null;
  goalStatus?: GoalStatus | null;
  todosDone?: number;
  todosTotal?: number;
  openspec?: { change: string; stage?: string | null; subject?: string | null } | null;
  jiraKey?: string | null;
  reviewLabel?: string | null;
  groupId?: string | null;
  reviewId?: string | null;
  leadRole?: TrackerLeadRole;
  launchedBy?: string | null;
  launchedByRole?: TrackerLeadRole;
  launchedByTitle?: string | null;
  /** When the launching lead last received a request, so only the sessions of its current ask join its anchor. */
  launchedByRequestAt?: string | null;
}

export interface TrackerAnchor {
  id: string;
  label: string;
  sessionIds: string[];
}

export interface TrackerTarget {
  backend: BackendId;
  ref: string;
  thinking: string;
}

/** What the tracker needs from the engine host. Tests give it fakes. */
export interface SessionTrackerPort {
  /** Every visible (non-archived) session's facts; archived, hidden runs, side chats and sub-agents are left out. */
  facts(): TrackerSessionFact[];
  /** Whether the session is a tracked session right now (visible and not archived). */
  isTracked(id: string): boolean;
  /** The active backend's tracker model: the configured one while offered and allowed, else the fastest good model. */
  resolveModel(backend: BackendId, want: { model: string | null; thinking: string }): Promise<TrackerTarget | null>;
  /** One plain model call on that target, with the given time limit. */
  runModel(input: { target: TrackerTarget; system: string; prompt: string; timeoutMs: number }): Promise<{ text: string }>;
  /** Told about deletions: `hidden` covers hook runs, side chats and sub-agents. */
  addRemoveListener(listener: (id: string, hidden: boolean) => void): () => void;
  /** Tests pin the clock. */
  now?: () => number;
}

export interface SessionTrackerOptions {
  hub: { publish(event: EventInput): unknown; subscribe(listener: (event: EngineEvent) => void): () => void };
  settings: { get(): Settings };
  port: SessionTrackerPort;
  file: string;
  debounceMs?: number;
  staleMs?: number;
  windowMs?: number;
  piTimeoutMs?: number;
  copilotTimeoutMs?: number;
}

interface TrackerStoreFile {
  version: 1;
  updatedAt: string | null;
  backend: BackendId | null;
  model: string | null;
  fallback: boolean;
  goals: SessionTrackerGoal[];
  /** Session id -> last observed message or turn-end time, so the activity window survives a restart. */
  activity?: Record<string, string>;
}

const emptyStore = (): TrackerStoreFile => ({
  version: 1,
  updatedAt: null,
  backend: null,
  model: null,
  fallback: false,
  goals: [],
  activity: {},
});

function ms(iso: string | null | undefined): number {
  if (!iso) return 0;
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : 0;
}

function oneLine(text: string, max: number): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Trims, collapses whitespace and cuts a label to `max` characters. */
export function cleanLabel(value: unknown, max = TRACKER_MAX_LABEL): string {
  if (typeof value !== 'string') return '';
  const flat = value.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  return flat.slice(0, Math.max(0, max)).trimEnd();
}

/** FNV-1a: a short stable id for a goal, so the same grouping keeps its key across refreshes. */
function hash(text: string): string {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return (value >>> 0).toString(36);
}

function goalId(seed: string): string {
  return `g_${hash(seed)}`;
}

export function sessionPhase(fact: Pick<TrackerSessionFact, 'state'>): TrackerPhase {
  if (fact.state === 'needs') return 'needs';
  if (fact.state === 'running') return 'working';
  if (fact.state === 'error') return 'failed';
  if (fact.state === 'interrupted') return 'interrupted';
  return 'done';
}

function phaseRank(fact: Pick<TrackerSessionFact, 'state'>): number {
  const phase = sessionPhase(fact);
  return phase === 'needs' ? 0 : phase === 'working' ? 1 : phase === 'failed' || phase === 'interrupted' ? 2 : 3;
}

function compareSessions(a: TrackerSessionFact, b: TrackerSessionFact): number {
  return phaseRank(a) - phaseRank(b) || ms(b.updatedAt) - ms(a.updatedAt) || a.id.localeCompare(b.id);
}

/** The last time the session did something that counts for the window: created, messaged, or finished a turn. */
export function sessionActivityMs(fact: TrackerSessionFact, activity: ReadonlyMap<string, string>): number {
  return Math.max(
    ms(fact.createdAt),
    ms(fact.lastTurnEndedAt),
    ms(fact.messagedAt),
    ms(fact.requestAt),
    ms(activity.get(fact.id)),
  );
}

/** The tracked sessions in the activity window: created/messaged/finished in the last 4 hours, or working/waiting. */
export function trackedSessions(
  facts: readonly TrackerSessionFact[],
  activity: ReadonlyMap<string, string>,
  now: number,
  windowMs = TRACKER_WINDOW_MS,
): TrackerSessionFact[] {
  return facts.filter((fact) => {
    const phase = sessionPhase(fact);
    if (phase === 'working' || phase === 'needs') return true;
    return now - sessionActivityMs(fact, activity) <= windowMs;
  });
}

export interface AnchorInfo {
  anchors: TrackerAnchor[];
  anchorOf: Map<string, string>;
}

/**
 * The deterministic anchors (design §4): sessions of one OpenSpec change, one Jira item / PR review group, or one
 * Workspace Master request. A shared workspace is never an anchor.
 */
export function buildAnchors(facts: readonly TrackerSessionFact[]): AnchorInfo {
  const byId = new Map(facts.map((fact) => [fact.id, fact]));
  const anchors = new Map<string, TrackerAnchor>();
  const anchorOf = new Map<string, string>();
  const add = (id: string, label: string, sessionId: string): void => {
    let anchor = anchors.get(id);
    if (!anchor) {
      anchor = { id, label: cleanLabel(label, TRACKER_MAX_LABEL) || 'Sessions', sessionIds: [] };
      anchors.set(id, anchor);
    }
    if (!anchor.sessionIds.includes(sessionId)) anchor.sessionIds.push(sessionId);
    anchorOf.set(sessionId, id);
  };
  const ordered = [...facts].sort((a, b) => ms(b.updatedAt) - ms(a.updatedAt) || a.id.localeCompare(b.id));
  for (const fact of ordered) {
    if (fact.openspec?.change) {
      add(`openspec:${fact.scopeId}:${fact.openspec.change}`, fact.openspec.change, fact.id);
      continue;
    }
    if (fact.groupId) {
      add(`review-group:${fact.groupId}`, fact.jiraKey ?? fact.reviewLabel ?? 'PR reviews', fact.id);
      continue;
    }
    if (fact.jiraKey) {
      add(`jira:${fact.jiraKey}`, fact.jiraKey, fact.id);
      continue;
    }
    if (fact.reviewId) {
      add(`review:${fact.reviewId}`, fact.reviewLabel ?? 'PR review', fact.id);
      continue;
    }
    if (fact.leadRole === 'workspace-master') {
      add(`request:${fact.id}`, fact.title, fact.id);
      continue;
    }
    if (fact.launchedBy && fact.launchedByRole === 'workspace-master') {
      const lead = byId.get(fact.launchedBy);
      const requestAt = ms(fact.launchedByRequestAt ?? lead?.requestAt);
      const created = ms(fact.createdAt);
      // Only the sessions launched for the lead's current ask join its request anchor; older ones are left to the
      // model (they usually carry a change or Jira anchor of their own).
      if (!requestAt || !created || created >= requestAt) {
        add(`request:${fact.launchedBy}`, fact.launchedByTitle ?? lead?.title ?? 'Request', fact.id);
      }
    }
  }
  return { anchors: [...anchors.values()], anchorOf };
}

/** Plain groups before any model answer: one per anchor, and each unanchored session on its own. */
export function structuralGoals(facts: readonly TrackerSessionFact[]): SessionTrackerGoal[] {
  const { anchors } = buildAnchors(facts);
  const goals: SessionTrackerGoal[] = [];
  const covered = new Set<string>();
  for (const anchor of anchors) {
    goals.push({ id: goalId(anchor.id), label: cleanLabel(anchor.label, TRACKER_MAX_LABEL) || 'Sessions', sessionIds: [...anchor.sessionIds] });
    for (const id of anchor.sessionIds) covered.add(id);
  }
  for (const fact of facts) {
    if (covered.has(fact.id)) continue;
    goals.push({ id: goalId(`single:${fact.id}`), label: cleanLabel(fact.title, TRACKER_MAX_LABEL) || 'Session', sessionIds: [fact.id] });
  }
  return goals;
}

/**
 * Orders goals and their sessions for display: goals with a session needing the user first, then working, then
 * failed, then all-done goals last; within a goal sessions needing the user first, working next, done last.
 */
export function orderGoals(goals: readonly SessionTrackerGoal[], facts: readonly TrackerSessionFact[]): SessionTrackerGoal[] {
  const byId = new Map(facts.map((fact) => [fact.id, fact]));
  const ordered: Array<{ goal: SessionTrackerGoal; rank: number; recent: number; index: number }> = [];
  for (const [index, goal] of goals.entries()) {
    const ids = goal.sessionIds.filter((id) => byId.has(id));
    if (!ids.length) continue;
    ids.sort((a, b) => compareSessions(byId.get(a)!, byId.get(b)!));
    const phases = ids.map((id) => sessionPhase(byId.get(id)!));
    const rank = phases.includes('needs') ? 0
      : phases.includes('working') ? 1
        : phases.some((phase) => phase === 'failed' || phase === 'interrupted') ? 2
          : 3;
    const recent = Math.max(...ids.map((id) => ms(byId.get(id)!.updatedAt)));
    const subgroups: SessionTrackerSubgroup[] = [];
    for (const subgroup of goal.subgroups ?? []) {
      const members = subgroup.sessionIds.filter((id) => ids.includes(id));
      if (!members.length) continue;
      members.sort((a, b) => compareSessions(byId.get(a)!, byId.get(b)!));
      subgroups.push({ label: subgroup.label, sessionIds: members });
    }
    ordered.push({
      goal: { id: goal.id, label: goal.label, ...(subgroups.length ? { subgroups } : {}), sessionIds: ids },
      rank,
      recent,
      index,
    });
  }
  ordered.sort((a, b) => a.rank - b.rank || b.recent - a.recent || a.index - b.index);
  return ordered.map((entry) => entry.goal);
}

/** The structural fallback: in-window sessions grouped by anchor and single titles, ordered for display. */
export function fallbackGoals(facts: readonly TrackerSessionFact[]): SessionTrackerGoal[] {
  return orderGoals(structuralGoals(facts), facts);
}

/**
 * Fits a stored model grouping to the sessions that are in the window right now: archived, deleted and idle
 * sessions drop out, and a goal with no remaining session disappears. Sessions that appeared since the last answer
 * join their anchor's goal or get a plain one-session goal until the model sees them.
 */
export function mergeStoredGoals(stored: readonly SessionTrackerGoal[], facts: readonly TrackerSessionFact[]): SessionTrackerGoal[] {
  const known = new Map(facts.map((fact) => [fact.id, fact]));
  const info = buildAnchors(facts);
  const filtered: SessionTrackerGoal[] = [];
  const covered = new Set<string>();
  for (const goal of stored) {
    const ids = goal.sessionIds.filter((id) => known.has(id) && !covered.has(id));
    for (const id of ids) covered.add(id);
    if (!ids.length) continue;
    const subgroups: SessionTrackerSubgroup[] = [];
    for (const subgroup of goal.subgroups ?? []) {
      const members = subgroup.sessionIds.filter((id) => ids.includes(id));
      if (members.length) subgroups.push({ label: subgroup.label, sessionIds: members });
    }
    filtered.push({ id: goal.id, label: goal.label, ...(subgroups.length ? { subgroups } : {}), sessionIds: ids });
  }
  const missing = facts.filter((fact) => !covered.has(fact.id));
  if (missing.length) {
    const anchorGoal = new Map<string, number>();
    for (const anchor of info.anchors) {
      for (const id of anchor.sessionIds) {
        const existing = filtered.findIndex((goal) => goal.sessionIds.includes(id));
        if (existing >= 0) {
          anchorGoal.set(anchor.id, existing);
          break;
        }
      }
    }
    for (const fact of missing) {
      const anchorId = info.anchorOf.get(fact.id);
      if (!anchorId) {
        filtered.push({ id: goalId(`single:${fact.id}`), label: cleanLabel(fact.title, TRACKER_MAX_LABEL) || 'Session', sessionIds: [fact.id] });
        continue;
      }
      const anchor = info.anchors.find((entry) => entry.id === anchorId)!;
      let index = anchorGoal.get(anchorId);
      if (index == null) {
        filtered.push({ id: goalId(anchor.id), label: cleanLabel(anchor.label, TRACKER_MAX_LABEL) || 'Sessions', sessionIds: [] });
        index = filtered.length - 1;
        anchorGoal.set(anchorId, index);
      }
      filtered[index]!.sessionIds.push(fact.id);
    }
  }
  return orderGoals(filtered, facts);
}

export interface PreviousLabel {
  goal: string;
  subgroup?: string;
}

/** How each session was grouped last time, passed to the model so labels stay stable. */
export function previousLabels(goals: readonly SessionTrackerGoal[]): Map<string, PreviousLabel> {
  const map = new Map<string, PreviousLabel>();
  for (const goal of goals) {
    const inSubgroup = new Set<string>();
    for (const subgroup of goal.subgroups ?? []) {
      for (const id of subgroup.sessionIds) {
        if (map.has(id)) continue;
        map.set(id, { goal: goal.label, subgroup: subgroup.label });
        inSubgroup.add(id);
      }
    }
    for (const id of goal.sessionIds) {
      if (map.has(id) || inSubgroup.has(id)) continue;
      map.set(id, { goal: goal.label });
    }
  }
  return map;
}

/** The JSON bundle the model reads: facts only, in-window sessions only, with their anchors and previous grouping. */
export function buildTrackerInput(
  nowIso: string,
  facts: readonly TrackerSessionFact[],
  anchors: readonly TrackerAnchor[],
  anchorOf: ReadonlyMap<string, string>,
  previous: ReadonlyMap<string, PreviousLabel>,
  activity: ReadonlyMap<string, string> = new Map(),
): unknown {
  return {
    now: nowIso,
    anchors: anchors.map((anchor) => ({ id: anchor.id, label: anchor.label, sessionIds: anchor.sessionIds })),
    sessions: [...facts]
      .sort((a, b) => compareSessions(a, b))
      .map((fact) => {
        const last = previous.get(fact.id);
        const activityMs = sessionActivityMs(fact, activity);
        return {
          id: fact.id,
          title: oneLine(fact.title, 120),
          emoji: fact.emoji ?? null,
          workspace: fact.workspace,
          repo: fact.repo ?? null,
          multiRepo: fact.multiRepo ?? null,
          change: fact.openspec?.change ?? null,
          stage: fact.openspec?.stage ?? null,
          subject: fact.openspec?.subject ? oneLine(fact.openspec.subject, 80) : null,
          jiraKey: fact.jiraKey ?? null,
          reviewGroup: fact.groupId ?? null,
          lead: fact.leadRole ?? null,
          launchedBy: fact.launchedByRole ?? null,
          goalStatus: fact.goalStatus ?? null,
          todos: fact.todosTotal ? `${fact.todosDone ?? 0}/${fact.todosTotal}` : null,
          state: sessionPhase(fact),
          lastResult: fact.lastResult ? oneLine(fact.lastResult, 200) : null,
          lastActivityAt: activityMs ? new Date(activityMs).toISOString() : fact.updatedAt,
          createdAt: fact.createdAt,
          anchor: anchorOf.get(fact.id) ?? null,
          previousGoal: last?.goal ?? null,
          previousSubgroup: last?.subgroup ?? null,
        };
      }),
  };
}

/** Reads the model's JSON answer; anything without a `goals` array is a failed refresh. */
export function parseTrackerAnswer(text: string): unknown {
  const raw = String(text ?? '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('the tracker answered without JSON');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new Error('the tracker answered with invalid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { goals?: unknown }).goals)) {
    throw new Error('the tracker answer has no goals');
  }
  return parsed;
}

interface RawGoal {
  label: string;
  ids: string[];
  subgroups: Array<{ label: string; ids: string[] }>;
}

/**
 * Checks and repairs the model's answer (design §5): unknown ids dropped, anchored sessions pulled back into one
 * goal, missing sessions kept in their anchor goal or given a one-session goal, labels trimmed and cut, subgroups
 * kept only for sessions in their goal.
 */
export function validateTrackerAnswer(
  answer: unknown,
  facts: readonly TrackerSessionFact[],
  anchors: readonly TrackerAnchor[],
  anchorOf: ReadonlyMap<string, string> = buildAnchors(facts).anchorOf,
): SessionTrackerGoal[] {
  const known = new Map(facts.map((fact) => [fact.id, fact]));
  const goals = (answer as { goals?: unknown } | null)?.goals;
  if (!Array.isArray(goals)) throw new Error('the tracker answer has no goals');
  const work: RawGoal[] = [];
  const owner = new Map<string, number>();
  const claim = (index: number, id: string): void => {
    if (!known.has(id) || owner.has(id)) return;
    owner.set(id, index);
    work[index]!.ids.push(id);
  };
  for (const raw of goals) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as { label?: unknown; sessionIds?: unknown; subgroups?: unknown };
    const subgroups: RawGoal['subgroups'] = [];
    const ids: string[] = [];
    if (Array.isArray(entry.sessionIds)) {
      for (const id of entry.sessionIds) if (typeof id === 'string') ids.push(id);
    }
    if (Array.isArray(entry.subgroups)) {
      for (const rawSubgroup of entry.subgroups) {
        if (!rawSubgroup || typeof rawSubgroup !== 'object') continue;
        const subgroup = rawSubgroup as { label?: unknown; sessionIds?: unknown };
        const members: string[] = [];
        if (Array.isArray(subgroup.sessionIds)) {
          for (const id of subgroup.sessionIds) if (typeof id === 'string') members.push(id);
        }
        ids.push(...members);
        subgroups.push({ label: cleanLabel(subgroup.label, TRACKER_MAX_SUBGROUP), ids: members });
      }
    }
    const index = work.length;
    work.push({ label: cleanLabel(entry.label, TRACKER_MAX_LABEL), ids: [], subgroups });
    for (const id of ids) claim(index, id);
  }
  // Anchored sessions stay together in one top-level goal: the first goal the answer put any of them in.
  for (const anchor of anchors) {
    const members = anchor.sessionIds.filter((id) => known.has(id));
    if (!members.length) continue;
    let target = -1;
    for (const id of members) {
      const index = owner.get(id);
      if (index != null && (target < 0 || index < target)) target = index;
    }
    if (target < 0) {
      work.push({ label: cleanLabel(anchor.label, TRACKER_MAX_LABEL) || 'Sessions', ids: [], subgroups: [] });
      target = work.length - 1;
    }
    for (const id of members) {
      const current = owner.get(id);
      if (current === target) continue;
      if (current != null) work[current]!.ids = work[current]!.ids.filter((entry) => entry !== id);
      owner.set(id, target);
      work[target]!.ids.push(id);
    }
  }
  // A session the model forgot: its anchor goal (already filled above), or its own one-session goal.
  for (const fact of facts) {
    if (owner.has(fact.id)) continue;
    const anchorId = anchorOf.get(fact.id);
    const anchorLabel = anchorId ? anchors.find((anchor) => anchor.id === anchorId)?.label : undefined;
    work.push({ label: cleanLabel(anchorLabel ?? fact.title, TRACKER_MAX_LABEL) || 'Session', ids: [fact.id], subgroups: [] });
    owner.set(fact.id, work.length - 1);
  }
  const result: SessionTrackerGoal[] = [];
  for (const goal of work) {
    const ids = goal.ids.filter((id) => known.has(id));
    if (!ids.length) continue;
    const label = goal.label || cleanLabel(known.get(ids[0]!)!.title, TRACKER_MAX_LABEL) || 'Session';
    const subgroups: SessionTrackerSubgroup[] = [];
    const seen = new Set<string>();
    for (const subgroup of goal.subgroups) {
      if (!subgroup.label) continue;
      const members: string[] = [];
      for (const id of subgroup.ids) {
        if (!ids.includes(id) || seen.has(id)) continue;
        seen.add(id);
        members.push(id);
      }
      if (members.length) subgroups.push({ label: subgroup.label, sessionIds: members });
    }
    result.push({ id: goalId(`${label}|${ids[0]}`), label, ...(subgroups.length ? { subgroups } : {}), sessionIds: ids });
  }
  return orderGoals(result, facts);
}

function readStore(file: string): TrackerStoreFile {
  const raw = readJson<Partial<TrackerStoreFile> | null>(file, null);
  const store = emptyStore();
  if (!raw || typeof raw !== 'object') return store;
  store.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
  store.backend = raw.backend === 'openrouter' || raw.backend === 'deepseek' || raw.backend === 'copilot' ? raw.backend : null;
  store.model = typeof raw.model === 'string' ? raw.model : null;
  store.fallback = raw.fallback === true;
  store.goals = sanitizeGoals(raw.goals);
  if (raw.activity && typeof raw.activity === 'object' && !Array.isArray(raw.activity)) {
    const activity: Record<string, string> = {};
    for (const [id, at] of Object.entries(raw.activity)) {
      if (typeof at === 'string' && Number.isFinite(Date.parse(at))) activity[id] = at;
    }
    store.activity = activity;
  }
  return store;
}

function sanitizeGoals(raw: unknown): SessionTrackerGoal[] {
  if (!Array.isArray(raw)) return [];
  const goals: SessionTrackerGoal[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const goal = entry as { id?: unknown; label?: unknown; sessionIds?: unknown; subgroups?: unknown };
    const label = cleanLabel(goal.label, TRACKER_MAX_LABEL);
    const ids = Array.isArray(goal.sessionIds) ? goal.sessionIds.filter((id): id is string => typeof id === 'string') : [];
    if (!label || !ids.length) continue;
    const subgroups: SessionTrackerSubgroup[] = [];
    if (Array.isArray(goal.subgroups)) {
      for (const rawSubgroup of goal.subgroups) {
        if (!rawSubgroup || typeof rawSubgroup !== 'object') continue;
        const subgroup = rawSubgroup as { label?: unknown; sessionIds?: unknown };
        const subLabel = cleanLabel(subgroup.label, TRACKER_MAX_SUBGROUP);
        const members = Array.isArray(subgroup.sessionIds)
          ? subgroup.sessionIds.filter((id): id is string => typeof id === 'string' && ids.includes(id))
          : [];
        if (subLabel && members.length) subgroups.push({ label: subLabel, sessionIds: members });
      }
    }
    const id = typeof goal.id === 'string' && goal.id ? goal.id : goalId(`${label}|${ids[0]}`);
    goals.push({ id, label, ...(subgroups.length ? { subgroups } : {}), sessionIds: ids });
  }
  return goals;
}

/** Keeps the tracker: the stored map, the debounced refresh and the stale rule (design §6). */
export class SessionTracker {
  #hub: SessionTrackerOptions['hub'];
  #settings: SessionTrackerOptions['settings'];
  #port: SessionTrackerPort;
  #file: string;
  #debounceMs: number;
  #staleMs: number;
  #windowMs: number;
  #piTimeoutMs: number;
  #copilotTimeoutMs: number;
  #data: TrackerStoreFile;
  #activity = new Map<string, string>();
  #dirty = false;
  #running = false;
  #timer: NodeJS.Timeout | undefined;
  #touchSeq = 0;
  #configKey = '';
  #unsubscribe: () => void;
  #unwatch: () => void;
  #closed = false;

  constructor(options: SessionTrackerOptions) {
    this.#hub = options.hub;
    this.#settings = options.settings;
    this.#port = options.port;
    this.#file = options.file;
    this.#debounceMs = options.debounceMs ?? TRACKER_DEBOUNCE_MS;
    this.#staleMs = options.staleMs ?? TRACKER_STALE_MS;
    this.#windowMs = options.windowMs ?? TRACKER_WINDOW_MS;
    this.#piTimeoutMs = options.piTimeoutMs ?? TRACKER_TIMEOUT_PI_MS;
    this.#copilotTimeoutMs = options.copilotTimeoutMs ?? TRACKER_TIMEOUT_COPILOT_MS;
    this.#data = readStore(options.file);
    this.#activity = new Map(Object.entries(this.#data.activity ?? {}));
    this.#configKey = this.#currentConfigKey();
    this.#unsubscribe = this.#hub.subscribe((event) => this.#onEvent(event));
    this.#unwatch = this.#port.addRemoveListener((id, hidden) => {
      if (hidden) return;
      this.#activity.delete(id);
      this.touch();
    });
  }

  #now(): number {
    return this.#port.now?.() ?? Date.now();
  }

  #iso(timestamp = this.#now()): string {
    return new Date(timestamp).toISOString();
  }

  #backend(): BackendId {
    return this.#settings.get().backend ?? 'openrouter';
  }

  #enabled(): boolean {
    const settings = this.#settings.get();
    return backendSessionTracker(settings, settings.backend ?? 'openrouter').enabled;
  }

  #currentConfigKey(): string {
    const settings = this.#settings.get();
    const backend = settings.backend ?? 'openrouter';
    const resolved = backendSessionTracker(settings, backend);
    return `${backend}|${resolved.model ?? 'auto'}|${resolved.thinking}|${resolved.enabled ? 'on' : 'off'}`;
  }

  #onEvent(event: EngineEvent): void {
    if (event.type === 'session.updated') {
      const session = event.session;
      if (session.hookRun || session.sideOf || session.parentId) return;
      this.touch();
      return;
    }
    if (event.type === 'message.user' || event.type === 'run.end' || event.type === 'run.start') {
      if (!this.#port.isTracked(event.sessionId)) return;
      if (event.type === 'message.user' || event.type === 'run.end') this.#markActivity(event.sessionId);
      this.touch();
    }
  }

  #markActivity(sessionId: string): void {
    this.#activity.set(sessionId, this.#iso());
  }

  #activityObject(): Record<string, string> {
    const now = this.#now();
    const entries = [...this.#activity.entries()]
      .filter(([, at]) => now - ms(at) <= 24 * 60 * 60 * 1000)
      .sort((a, b) => ms(b[1]) - ms(a[1]))
      .slice(0, 400);
    this.#activity = new Map(entries);
    return Object.fromEntries(entries);
  }

  #save(): void {
    if (this.#closed) return;
    this.#data.activity = this.#activityObject();
    writeJson(this.#file, this.#data);
  }

  #publish(): void {
    if (this.#closed) return;
    this.#hub.publish({ type: 'session-tracker.changed', sessionId: '', tracker: this.snapshot() });
  }

  /** Marks the store stale after a tracked session changed and restarts the quiet timer. */
  touch(): void {
    this.#touchSeq += 1;
    this.#dirty = true;
    if (!this.#enabled()) return;
    this.#schedule();
  }

  #schedule(): void {
    if (this.#closed) return;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#refresh(false);
    }, this.#debounceMs);
    this.#timer.unref?.();
  }

  #clearTimer(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /** Called after Settings saved: a changed backend, model, effort or switch marks the map stale and updates windows. */
  settingsChanged(): void {
    const next = this.#currentConfigKey();
    if (next === this.#configKey) return;
    this.#configKey = next;
    if (!this.#enabled()) {
      this.#clearTimer();
      this.#dirty = true;
      this.#publish();
      return;
    }
    this.#dirty = true;
    this.#publish();
    this.#schedule();
  }

  /** True when a tracked session changed since the last answer, or the grouping is older than the stale time. */
  #isStale(): boolean {
    if (!this.#enabled()) return false;
    if (this.#dirty) return true;
    const updated = ms(this.#data.updatedAt);
    return !this.#data.updatedAt || !updated || this.#now() - updated > this.#staleMs;
  }

  /** The map every window sees: the last good grouping fitted to the sessions in the window right now. */
  snapshot(): SessionTrackerState {
    const now = this.#now();
    const settings = this.#settings.get();
    const backend = settings.backend ?? 'openrouter';
    const enabled = backendSessionTracker(settings, backend).enabled;
    const facts = this.#port.facts();
    const tracked = trackedSessions(facts, this.#activity, now, this.#windowMs);
    const stored = this.#data.goals;
    const usingStored = this.#data.updatedAt != null && !this.#data.fallback;
    const goals = usingStored ? mergeStoredGoals(stored, tracked) : fallbackGoals(tracked);
    return {
      version: 1,
      updatedAt: this.#data.updatedAt,
      backend: this.#data.backend,
      model: this.#data.model,
      fallback: !usingStored,
      enabled,
      stale: this.#isStale(),
      ...(this.#running ? { refreshing: true } : {}),
      goals,
    };
  }

  /** The UI calls this when Ctrl+P opens: starts a refresh when stale (or forced) and answers with the current map. */
  requestRefresh(force = false): SessionTrackerState {
    if (this.#enabled() && !this.#running && (force || this.#isStale())) void this.#refresh(force);
    return this.snapshot();
  }

  async #refresh(force: boolean): Promise<void> {
    if (this.#running) {
      this.#dirty = true;
      return;
    }
    const settings = this.#settings.get();
    const backend = settings.backend ?? 'openrouter';
    const resolved = backendSessionTracker(settings, backend);
    if (!resolved.enabled) return;
    if (!force && !this.#isStale()) return;
    this.#running = true;
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    }
    const seq = this.#touchSeq;
    const now = this.#now();
    try {
      const facts = this.#port.facts();
      const tracked = trackedSessions(facts, this.#activity, now, this.#windowMs);
      if (!tracked.length) {
        this.#data = { version: 1, updatedAt: this.#iso(now), backend: null, model: null, fallback: false, goals: [], activity: this.#activityObject() };
        this.#dirty = this.#touchSeq !== seq;
        this.#save();
        this.#publish();
        return;
      }
      const target = await this.#port.resolveModel(backend, { model: resolved.model, thinking: resolved.thinking }).catch(() => null);
      if (!target) {
        // No model on this backend: no call, the last grouping (or the structural fallback) stays.
        this.#dirty = this.#touchSeq !== seq;
        return;
      }
      const info = buildAnchors(tracked);
      const input = buildTrackerInput(this.#iso(now), tracked, info.anchors, info.anchorOf, previousLabels(this.#data.goals), this.#activity);
      const prompt = `<tracker_input>\n${JSON.stringify(input)}\n</tracker_input>`;
      const timeoutMs = target.backend === 'copilot' ? this.#copilotTimeoutMs : this.#piTimeoutMs;
      const answer = await this.#port.runModel({ target, system: TRACKER_SYSTEM_PROMPT, prompt, timeoutMs });
      const goals = validateTrackerAnswer(parseTrackerAnswer(answer.text), tracked, info.anchors, info.anchorOf);
      this.#data = {
        version: 1,
        updatedAt: this.#iso(),
        backend: target.backend,
        model: target.ref,
        fallback: false,
        goals,
        activity: this.#activityObject(),
      };
      this.#dirty = this.#touchSeq !== seq;
      this.#save();
      this.#publish();
    } catch {
      // Fail-soft: a timeout, an error or an unusable answer leaves the last good grouping in place.
      this.#dirty = this.#touchSeq !== seq;
    } finally {
      this.#running = false;
      if (this.#dirty && this.#enabled() && !this.#closed) this.#schedule();
    }
  }

  /** Stops timers and listeners (tests and engine shutdown). */
  dispose(): void {
    this.#closed = true;
    this.#clearTimer();
    this.#unsubscribe();
    this.#unwatch();
  }
}

/** A tracker state for an engine/test without one: switched off and empty. */
export const EMPTY_TRACKER_STATE: SessionTrackerState = {
  version: 1,
  updatedAt: null,
  backend: null,
  model: null,
  fallback: true,
  enabled: false,
  stale: false,
  goals: [],
};
