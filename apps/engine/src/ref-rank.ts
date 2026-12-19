/**
 * How relevant one reference candidate is. `references.ts` gathers what every source offers; this decides what the
 * menu shows first, from the query the reader typed, where the candidates live, and what the draft already carries.
 *
 * The weights are one table (`RANK_WEIGHTS`) so the behaviour can be read and argued about in one place. Match
 * quality is scored in classes hundreds of points apart, and every other signal is tens of points, so a better match
 * always wins a tie-breaking bonus and no bonus can lift a weak match over an exact one.
 *
 * The output keeps the menu's contract: contiguous group blocks, the blocks ordered by their best row, the rows
 * inside a block ordered by score, every group capped. The reader sees "what matters, grouped", not an interleave.
 */
import path from 'node:path';
import { fuzzyScore, REF_GROUPS, type RefCandidate, type RefGroupId } from '@howlness/protocol';

export type AttachmentKind = 'image' | 'text' | 'document';

/** An attachment the composer holds and has not sent yet: only the page knows it, so the route passes it along. */
export interface DraftAttachment {
  name: string;
  kind: AttachmentKind;
  /** Its number in the session, when it has one: the row names something the prompt can point at. */
  number?: number;
}

/**
 * The weights, and why each is what it is. Pure constants: no score depends on anything outside this table except
 * the candidate's own texts and paths.
 */
export const RANK_WEIGHTS = {
  /**
   * Match quality, one class per candidate (the best class over its texts). Ranges are deliberate: an exact name
   * is 200 above a prefix, a prefix 150 above a word start, a word start 150 above a substring, a substring 200
   * above a fuzzy subsequence, so no combination of the bonuses below can reorder across classes.
   */
  match: { exact: 1000, prefix: 800, word: 650, substring: 500, fuzzy: 300 },
  /** Inside a class only: `fuzzyScore` (up to 1000) divided by 50, at most 20. Shorter and closer names lead. */
  matchFine: 50,
  /** An empty query matches everything: rank by what the draft is about instead of by "whatever the source sent". */
  empty: { attachments: 900, currentBranch: 600, workingDiff: 500, branchDiff: 450 },
  /**
   * Attachment affinity, the point of the feature: with a picture or a file in the draft, what looks like it is
   * far more likely to be what the prompt is about than what merely matches the letters.
   */
  attachment: {
    /**
     * An attachment row the draft itself carries: that is the number the prompt can name right now, so a row that
     * matches the query leads any same-class row from another group (about 300 is one whole fine-score range).
     */
    self: 300,
    /** An attachment this session already holds but the draft does not: referenceable, not what is being written. */
    stored: 60,
    /** The candidate's file name is the attachment's stem (`login.png` → `login.ts`). */
    stem: 160,
    /** The candidate's file name starts with the attachment's stem (`login-page.ts`). */
    stemPrefix: 90,
    /** The candidate sits in a folder named for the attachment's kind (`docs/images/…` for a picture). */
    folder: 120,
    /** The candidate's extension belongs to the attachment's kind (a picture favours images). */
    kind: 90,
  },
  /** Path proximity: the session's own folder first, and a shallow path above a deep one. */
  path: { inside: 30, depth: -6, maxDepthPenalty: -30 },
  /** Freshness, where the source hands over a list newest first: the 3 newest are worth more than the next 5. */
  fresh: { first: 25, warm: 12, firstCount: 3, warmCount: 8 },
  /** Source control context, when the reader did type something. */
  scm: { currentBranch: 120, workingDiff: 80, branchDiff: 60 },
  /** Group priors: a tie-break only (tens of points, against hundreds between match classes). */
  group: { openspec: 6, scm: 4, files: 20, artifacts: 8, sessions: 0, workspaces: -8, secrets: 12, attachments: 0, agents: 10, skills: 4, models: 2, hooks: 0 } as Record<RefGroupId, number>,
} as const;

/** A candidate with the signals its source knows, before it is scored. */
export interface RankItem extends RefCandidate {
  /** The texts the typed query may match: a name, a path, a title, a hash. */
  match: string[];
  /** The path the candidate names, relative to the session folder (files, folders) or absolute (workspaces). */
  path?: string;
  /** Its 0-based position in a source list that is ordered newest first. */
  order?: number;
  /** This is the branch the session has checked out. */
  current?: boolean;
}

export interface RankContext {
  /** What the reader has typed after the `/` or the word. */
  query: string;
  /** The session folder: a path in it is the session's own. */
  cwd: string;
  /** What the composer holds and has not sent, newest last. Empty for a plain prompt. */
  attachments: DraftAttachment[];
}

const MATCH_ORDER = ['exact', 'prefix', 'word', 'substring', 'fuzzy'] as const;
type MatchClass = (typeof MATCH_ORDER)[number];

const BOUNDARY = /[\s/\\._:#-]/;

/** The best way the query matches one text: exact, prefix, at a word or path boundary, inside, or letters in order. */
export function matchClass(query: string, text: string): MatchClass | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const t = text.toLowerCase();
  if (t === q) return 'exact';
  if (t.startsWith(q)) return 'prefix';
  const at = t.indexOf(q);
  if (at >= 0) return BOUNDARY.test(t[at - 1]!) ? 'word' : 'substring';
  return fuzzyScore(q, t) === null ? null : 'fuzzy';
}

/** An exact match is 1000, a prefix 800, a word start 650, a substring 500, a fuzzy subsequence 300, plus ≤20 fine. */
export function matchScore(query: string, texts: string[]): { score: number; fine: number } | null {
  let bestRank = -1;
  let bestFine = 0;
  for (const text of texts) {
    const found = matchClass(query, text);
    if (!found) continue;
    const rank = MATCH_ORDER.indexOf(found);
    const fine = (fuzzyScore(query, text) ?? 0) / RANK_WEIGHTS.matchFine;
    if (bestRank < 0 || rank < bestRank || (rank === bestRank && fine > bestFine)) {
      bestRank = rank;
      bestFine = fine;
    }
  }
  if (bestRank < 0) return null;
  return { score: RANK_WEIGHTS.match[MATCH_ORDER[bestRank]!] + Math.min(bestFine, 20), fine: bestFine };
}

/** The file name without its folder and extension, in lower case: `shots/login.PNG` → `login`. */
export function stemOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base).toLowerCase();
}

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** Which extensions read as the same kind of thing as an attachment. */
const KIND_EXTENSION: Record<AttachmentKind, string[]> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico'],
  document: ['pdf', 'md', 'doc', 'docx', 'txt', 'rtf', 'odt', 'xls', 'xlsx', 'ppt', 'pptx', 'key', 'csv'],
  text: ['txt', 'md', 'log', 'json', 'yaml', 'yml', 'csv', 'ts', 'js', 'tsx', 'jsx', 'svelte', 'py', 'rs', 'go', 'java', 'sh', 'toml', 'ini', 'html', 'css'],
};

/** Folders whose name says what they hold, per attachment kind. */
const KIND_FOLDER: Record<AttachmentKind, string[]> = {
  image: ['images', 'image', 'img', 'imgs', 'screenshots', 'shots', 'assets', 'media', 'icons', 'figma'],
  document: ['docs', 'doc', 'documents', 'specs', 'pdf'],
  text: ['logs', 'log', 'text', 'data', 'fixtures'],
};

/**
 * How much a candidate looks like what the draft's attachments are about: the same file, a folder of that kind of
 * thing, the same kind of extension, or the attachment row itself. The best single attachment counts, not the sum.
 */
export function attachmentAffinity(item: RankItem, attachments: DraftAttachment[]): number {
  if (attachments.length === 0) return 0;
  if (item.group === 'attachments') {
    const number = Number(item.ref.id);
    return attachments.some((attachment) => attachment.number === number) ? RANK_WEIGHTS.attachment.self : RANK_WEIGHTS.attachment.stored;
  }
  const named = item.path ?? item.label;
  const stem = stemOf(named);
  const extension = extensionOf(named);
  const folders = (item.path ?? '').toLowerCase().split('/').slice(0, -1);
  let best = 0;
  for (const attachment of attachments) {
    const want = stemOf(attachment.name);
    let score = 0;
    if (want.length >= 2 && stem === want) score += RANK_WEIGHTS.attachment.stem;
    else if (want.length >= 3 && stem.startsWith(want)) score += RANK_WEIGHTS.attachment.stemPrefix;
    if (extension && KIND_EXTENSION[attachment.kind].includes(extension)) score += RANK_WEIGHTS.attachment.kind;
    if (folders.some((folder) => KIND_FOLDER[attachment.kind].includes(folder))) score += RANK_WEIGHTS.attachment.folder;
    best = Math.max(best, score);
  }
  return best;
}

const isInside = (cwd: string, full: string): boolean => {
  const back = path.relative(path.resolve(cwd), path.resolve(full));
  return back === '' || (!back.startsWith('..') && !path.isAbsolute(back));
};

/** The session's own folder is the likely one, and a file two folders deep is more likely than one six deep. */
export function pathProximity(item: RankItem, cwd: string): number {
  if (!item.path) return 0;
  // A workspace names an absolute folder: what matters is whether it is this session's own.
  if (path.isAbsolute(item.path)) return isInside(cwd, item.path) ? RANK_WEIGHTS.path.inside : 0;
  const segments = item.path.split(/[\\/]/).filter(Boolean).length;
  const beyond = Math.max(0, segments - 2);
  return Math.max(RANK_WEIGHTS.path.maxDepthPenalty, beyond * RANK_WEIGHTS.path.depth);
}

/** The 3 newest of a newest-first list are worth more than the next 5; anything older says nothing extra. */
export function freshness(order: number | undefined): number {
  if (order === undefined) return 0;
  if (order < RANK_WEIGHTS.fresh.firstCount) return RANK_WEIGHTS.fresh.first;
  if (order < RANK_WEIGHTS.fresh.warmCount) return RANK_WEIGHTS.fresh.warm;
  return 0;
}

/** What the session's own git state says, and - for an empty query - what the draft's attachments say. */
export function contextScore(item: RankItem, emptyQuery: boolean): number {
  let score = 0;
  if (item.current) score += emptyQuery ? RANK_WEIGHTS.empty.currentBranch : RANK_WEIGHTS.scm.currentBranch;
  if (item.ref.kind === 'diff') {
    if (item.ref.id === 'working') score += emptyQuery ? RANK_WEIGHTS.empty.workingDiff : RANK_WEIGHTS.scm.workingDiff;
    if (item.ref.id === 'branch') score += emptyQuery ? RANK_WEIGHTS.empty.branchDiff : RANK_WEIGHTS.scm.branchDiff;
  }
  if (emptyQuery && item.group === 'attachments') score += RANK_WEIGHTS.empty.attachments;
  return score;
}

/** One candidate's score, or null when the typed query does not match it at all. */
export function scoreItem(item: RankItem, context: RankContext): number | null {
  const emptyQuery = !context.query.trim();
  const match = emptyQuery ? { score: 0, fine: 0 } : matchScore(context.query, item.match.length ? item.match : [item.label]);
  if (!match) return null;
  return match.score
    + attachmentAffinity(item, context.attachments)
    + pathProximity(item, context.cwd)
    + freshness(item.order)
    + contextScore(item, emptyQuery)
    + RANK_WEIGHTS.group[item.group];
}

const row = (item: RankItem): RefCandidate => ({
  group: item.group,
  ref: item.ref,
  label: item.label,
  ...(item.detail ? { detail: item.detail } : {}),
});

/**
 * The menu rows: contiguous group blocks, ordered by their best row, rows inside a block by score, at most
 * `perGroup` rows each so one group cannot drown the others.
 */
export function rankCandidates(items: RankItem[], context: RankContext, perGroup = 8): RefCandidate[] {
  const scored: Array<{ item: RankItem; score: number; index: number }> = [];
  items.forEach((item, index) => {
    const score = scoreItem(item, context);
    if (score !== null) scored.push({ item, score, index });
  });
  const blocks = new Map<RefGroupId, Array<{ item: RankItem; score: number; index: number }>>();
  for (const entry of scored) {
    const rows = blocks.get(entry.item.group);
    if (rows) rows.push(entry);
    else blocks.set(entry.item.group, [entry]);
  }
  return [...blocks.entries()]
    .map(([group, rows]) => {
      const sorted = [...rows].sort((a, b) => b.score - a.score || a.index - b.index);
      return { rows: sorted.slice(0, perGroup).map((entry) => row(entry.item)), best: sorted[0]!.score, at: REF_GROUPS.findIndex((entry) => entry.id === group) };
    })
    .sort((a, b) => b.best - a.best || a.at - b.at)
    .flatMap((block) => block.rows);
}
