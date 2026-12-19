/**
 * What the reference menu shows. The engine answers for everything it knows (files, git, OpenSpec, artifacts,
 * sessions, workspaces) and ranks it; the page tells it which attachments the draft holds, because the composer's
 * unsent pictures are only known here. `quiet` picks the few candidates that are clearly what a word means.
 */
import { clearlyMatches, fuzzyScore, type AttachmentRef, type RefCandidate, type RefGroupId } from '@howlness/protocol';
import { api } from './api';

/** The same cap the engine applies to the `att` parameters: a pile of pictures cannot flood the request. */
const MAX_ATTACHMENT_CONTEXT = 6;

/**
 * Per group, in the order the engine ranked the blocks (`ref-rank.ts` sorts them by their best row), and every group
 * capped so none drowns the rest. Rows already in the engine's order keep it.
 */
export function orderCandidates(candidates: RefCandidate[], perGroup = 5): RefCandidate[] {
  const blocks = new Map<RefGroupId, RefCandidate[]>();
  for (const candidate of candidates) {
    const rows = blocks.get(candidate.group);
    if (rows) rows.push(candidate);
    else blocks.set(candidate.group, [candidate]);
  }
  return [...blocks.values()].flatMap((rows) => rows.slice(0, perGroup));
}

/** The session's attachments that match `query`, as menu rows. */
export function attachmentCandidates(attachments: AttachmentRef[], query: string): RefCandidate[] {
  return attachments
    .filter((item): item is AttachmentRef & { number: number } => typeof item.number === 'number')
    .map((item) => {
      const label = `${item.kind === 'image' ? 'image' : 'file'} #${item.number}`;
      const scores = [label, item.name, `#${item.number}`].map((text) => fuzzyScore(query, text)).filter((score): score is number => score !== null);
      return { score: scores.length ? Math.max(...scores) : null, candidate: { group: 'attachments' as const, ref: { kind: 'att' as const, id: String(item.number) }, label, detail: item.name } };
    })
    .filter((entry) => entry.score !== null)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || b.candidate.ref.id.localeCompare(a.candidate.ref.id, undefined, { numeric: true }))
    .map((entry) => entry.candidate);
}

/**
 * The row Enter takes before anyone has moved: the strongest match for what was typed, wherever its group sits, so a
 * loose match in an earlier group (a branch whose letters happen to contain the query) does not beat the file named
 * exactly that. With nothing typed, the first row.
 */
export function bestIndex(candidates: RefCandidate[], query: string): number {
  if (!query.trim()) return 0;
  let best = 0;
  let bestScore = -Infinity;
  candidates.forEach((candidate, index) => {
    const id = candidate.ref.id.toLowerCase();
    const texts = [candidate.label, id.split('/').pop() ?? id, candidate.detail ?? ''];
    const score = Math.max(...texts.map((text) => fuzzyScore(query, text) ?? -Infinity));
    if (score > bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
}

export interface MenuRequest {
  scopeId: string | null;
  sessionId: string | null;
  query: string;
  groups?: RefGroupId[];
  attachments: AttachmentRef[];
}

/** The key a row is unique by: a group lists one row per reference. */
const rowKey = (candidate: RefCandidate): string => `${candidate.group}:${candidate.ref.kind}:${candidate.ref.id}`;

/** How long an engine answer for one query is reused: retyping or backspacing to a query seen a moment ago is instant. */
const ENGINE_CACHE_TTL_MS = 10_000;
const ENGINE_CACHE_MAX = 60;
const engineCache = new Map<string, { at: number; rows: RefCandidate[] }>();
/** Requests for the same query already on the wire: two callers share the one request instead of starting a second. */
const engineInflight = new Map<string, Promise<RefCandidate[]>>();

/** Forgets every cached answer (tests, and a full refresh if a caller ever needs one). */
export function clearCandidateCache(): void {
  engineCache.clear();
  engineInflight.clear();
}

/** The engine request for a menu query: cached for ENGINE_CACHE_TTL_MS, and shared while in flight. A failure is not
 * cached, so the next keystroke tries again. */
async function engineCandidates(path: string, key: string): Promise<RefCandidate[]> {
  const now = Date.now();
  const cached = engineCache.get(key);
  if (cached && now - cached.at < ENGINE_CACHE_TTL_MS) return cached.rows;
  const pending = engineInflight.get(key);
  if (pending) return pending;
  const request = api.get<{ candidates: RefCandidate[] }>(path).then((answer) => {
    engineCache.set(key, { at: Date.now(), rows: answer.candidates });
    if (engineCache.size > ENGINE_CACHE_MAX) {
      const stale = [...engineCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, engineCache.size - ENGINE_CACHE_MAX);
      for (const [old] of stale) engineCache.delete(old);
    }
    return answer.candidates;
  });
  const shared = request.finally(() => {
    if (engineInflight.get(key) === shared) engineInflight.delete(key);
  });
  engineInflight.set(key, shared);
  return shared;
}

/**
 * The menu rows for a request: the engine's ranked rows, with the page's own attachment rows where the engine put
 * that block (it lists them itself when the draft carries some; the page knows the current names and numbers).
 * The engine's answer is cached per query for a few seconds, so the menu filtering as the reader types does not ask
 * the engine again for a query it just answered.
 */
export async function loadCandidates(request: MenuRequest): Promise<RefCandidate[]> {
  const wantAttachments = !request.groups || request.groups.includes('attachments');
  const withAttachments = wantAttachments && request.attachments.length > 0;
  let engine: RefCandidate[] = [];
  if (request.scopeId && (!request.groups || request.groups.length > 0)) {
    const params = new URLSearchParams({ scope: request.scopeId, q: request.query });
    if (request.sessionId) params.set('session', request.sessionId);
    if (request.groups?.length) params.set('groups', request.groups.join(','));
    const atts = withAttachments ? request.attachments.slice(0, MAX_ATTACHMENT_CONTEXT) : [];
    for (const item of atts) params.append('att', `${item.kind}:${item.number ?? ''}:${item.name}`);
    // The draft's attachments feed the engine's ranking, so they are part of the key the answer is cached under.
    const key = [request.scopeId, request.sessionId ?? '', request.groups?.join(',') ?? '*', request.query, atts.map((item) => `${item.kind}:${item.number ?? ''}:${item.name}`).join('|')].join('\u0000');
    engine = (await engineCandidates(`/api/refs/suggest?${params}`, key))
      .filter((item) => item.group !== 'attachments' || withAttachments);
  }
  const own = withAttachments ? attachmentCandidates(request.attachments, request.query) : [];
  // The page's row wins for a reference it knows: its name and chips are the current ones.
  const rows = new Map<string, RefCandidate>();
  for (const item of [...engine, ...own]) rows.set(rowKey(item), item);
  return orderCandidates([...rows.values()]);
}

const HEX = /^[0-9a-f]{7,}$/i;

/**
 * The few candidates a word being typed clearly names: its first characters are the first characters of a file or
 * folder name, an artifact, an OpenSpec change or spec, a commit hash, or a branch name that looks like one (it holds a
 * `/` or `-`). Sessions, workspaces and attachments are never suggested unasked, and a common word ("main", "fix")
 * does not turn into a branch.
 */
export function quietCandidates(word: string, candidates: RefCandidate[], limit = 3): RefCandidate[] {
  const w = word.toLowerCase();
  const keep = candidates.filter((candidate) => {
    switch (candidate.ref.kind) {
      case 'file':
      case 'folder': {
        const id = candidate.ref.id.toLowerCase();
        const base = id.split('/').pop() ?? id;
        return clearlyMatches(w, base) || (w.includes('/') && clearlyMatches(w, id));
      }
      case 'artifact':
      case 'change':
      case 'spec':
        return clearlyMatches(w, candidate.label) || clearlyMatches(w, candidate.ref.id);
      case 'branch':
        return /[/-]/.test(candidate.ref.id) && clearlyMatches(w, candidate.ref.id);
      case 'commit':
        return HEX.test(w) && candidate.ref.id.toLowerCase().startsWith(w);
      default:
        return false;
    }
  });
  return keep.slice(0, limit);
}
