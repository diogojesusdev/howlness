/**
 * Inline references: howlness resources named in a prompt in a way the agent cannot misread.
 *
 * The prompt stays plain text. A reference is a token, `⟦kind:id⟧`, that the composer draws as a chip. The text the
 * agent receives keeps the tokens where the user put them and ends with a short table that says what each one is
 * (see the engine's `references.ts`), so "[image #2]" in the middle of a sentence is never a guess.
 *
 * Why this syntax: the mathematical white brackets U+27E6/U+27E7 almost never occur in prose, code or logs, a model
 * reads them as a unit, they survive copy and paste as ordinary characters, and `grep ⟦` finds every reference. A
 * `⟧` or `\` inside an id is written with a backslash in front, so any id round-trips.
 *
 * A reference is never a command: nothing is executed because a token is in a prompt.
 */

export const REF_KINDS = ['file', 'folder', 'artifact', 'session', 'workspace', 'att', 'branch', 'commit', 'diff', 'change', 'spec', 'step'] as const;
export type RefKind = (typeof REF_KINDS)[number];

/** What a reference points at: its kind, and an id that is meaningful for that kind (see `REF_KIND_INFO`). */
export interface PromptRef {
  kind: RefKind;
  id: string;
}

export type RefGroupId = 'openspec' | 'scm' | 'files' | 'artifacts' | 'sessions' | 'workspaces' | 'attachments';

export interface RefKindInfo {
  group: RefGroupId;
  /** The word shown next to the reference: "branch", "image". */
  noun: string;
  /** What `id` holds, for the table and the docs. */
  id: string;
}

export const REF_KIND_INFO: Record<RefKind, RefKindInfo> = {
  file: { group: 'files', noun: 'file', id: 'path relative to the session folder, with / separators' },
  folder: { group: 'files', noun: 'folder', id: 'path relative to the session folder, with / separators' },
  artifact: { group: 'artifacts', noun: 'artifact', id: 'artifact id' },
  session: { group: 'sessions', noun: 'session', id: 'session id' },
  workspace: { group: 'workspaces', noun: 'workspace', id: 'repo or folder id' },
  att: { group: 'attachments', noun: 'attachment', id: 'the attachment number in this session (#1, #2, …)' },
  branch: { group: 'scm', noun: 'branch', id: 'branch name' },
  commit: { group: 'scm', noun: 'commit', id: 'commit hash (7+ hex digits)' },
  diff: { group: 'scm', noun: 'diff', id: '`working` (uncommitted changes), `branch` (this branch against the default branch) or a commit hash' },
  change: { group: 'openspec', noun: 'OpenSpec change', id: 'change name' },
  spec: { group: 'openspec', noun: 'OpenSpec spec', id: 'capability name' },
  step: { group: 'openspec', noun: 'OpenSpec step', id: '`change/step` (for example `add-login/2.1`)' },
};

/** The groups of the reference menu, in the order the menu shows them. */
export const REF_GROUPS: Array<{ id: RefGroupId; label: string; /** Words that narrow the menu to this group: `/files foo`. */ words: string[] }> = [
  { id: 'openspec', label: 'OpenSpec', words: ['openspec', 'spec', 'specs', 'change', 'changes', 'step', 'steps', 'task', 'tasks'] },
  { id: 'scm', label: 'Source control', words: ['scm', 'git', 'branch', 'branches', 'commit', 'commits', 'diff', 'diffs'] },
  { id: 'files', label: 'Files', words: ['file', 'files', 'folder', 'folders', 'path'] },
  { id: 'artifacts', label: 'Artifacts', words: ['artifact', 'artifacts'] },
  { id: 'sessions', label: 'Sessions', words: ['session', 'sessions', 'chat', 'chats'] },
  { id: 'workspaces', label: 'Workspaces', words: ['workspace', 'workspaces', 'repo', 'repos'] },
  { id: 'attachments', label: 'Attachments', words: ['att', 'attachment', 'attachments', 'image', 'images', 'paste'] },
];

export const REF_OPEN = '⟦';
export const REF_CLOSE = '⟧';

export function isRefKind(value: unknown): value is RefKind {
  return typeof value === 'string' && (REF_KINDS as readonly string[]).includes(value);
}

function escapeId(id: string): string {
  return id.replace(/\r?\n/g, ' ').replace(/[\\⟧]/g, (char) => `\\${char}`);
}

/** The token for a reference: `⟦file:src/a.ts⟧`. */
export function refToken(ref: PromptRef): string {
  return `${REF_OPEN}${ref.kind}:${escapeId(ref.id)}${REF_CLOSE}`;
}

/** One reference per match: kind in lower case, then an id that may hold escaped `\⟧` and `\\`. */
const TOKEN = /⟦([a-z]+):((?:[^⟧\\\n]|\\[^\n])*)⟧/g;

export type PromptSegment =
  | { type: 'text'; text: string }
  | { type: 'ref'; ref: PromptRef; token: string };

/** Splits prompt text into plain text and references. Anything that does not parse as a token stays text. */
export function parsePrompt(text: string): PromptSegment[] {
  const segments: PromptSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const kind = match[1]!;
    const id = match[2]!.replace(/\\([\\⟧])/g, '$1').trim();
    if (!isRefKind(kind) || !id) continue;
    const at = match.index ?? 0;
    if (at > last) segments.push({ type: 'text', text: text.slice(last, at) });
    segments.push({ type: 'ref', ref: { kind, id }, token: match[0] });
    last = at + match[0].length;
  }
  if (last < text.length) segments.push({ type: 'text', text: text.slice(last) });
  return segments;
}

/** Joins segments back into prompt text; `parsePrompt(serializePrompt(x))` gives `x` back. */
export function serializePrompt(segments: PromptSegment[]): string {
  return segments.map((segment) => (segment.type === 'text' ? segment.text : refToken(segment.ref))).join('');
}

/** The distinct references of a prompt, in the order they first appear. */
export function extractRefs(text: string): PromptRef[] {
  const seen = new Set<string>();
  const found: PromptRef[] = [];
  for (const segment of parsePrompt(text)) {
    if (segment.type !== 'ref') continue;
    const key = `${segment.ref.kind}:${segment.ref.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(segment.ref);
  }
  return found;
}

/** Rewrites every reference with `change`: return a new ref, or null to leave it. Used to renumber attachments. */
export function mapRefs(text: string, change: (ref: PromptRef) => PromptRef | null): string {
  return serializePrompt(parsePrompt(text).map((segment) => {
    if (segment.type !== 'ref') return segment;
    const next = change(segment.ref);
    return next ? { type: 'ref', ref: next, token: refToken(next) } : segment;
  }));
}

/** The words a person reads for a reference when nothing better is known: the file name, the branch, `#2`. */
export function refFallbackLabel(ref: PromptRef): string {
  switch (ref.kind) {
    case 'file':
    case 'folder':
      return ref.id.split('/').filter(Boolean).pop() ?? ref.id;
    case 'att':
      return `#${ref.id}`;
    case 'commit':
      return ref.id.slice(0, 7);
    case 'diff':
      return ref.id === 'working' ? 'working changes' : ref.id === 'branch' ? 'branch changes' : `diff ${ref.id.slice(0, 7)}`;
    case 'step':
      return ref.id.includes('/') ? ref.id.slice(ref.id.indexOf('/') + 1) : ref.id;
    default:
      return ref.id;
  }
}

/** The prompt as a person would read it in a title or a one-line preview: each reference written as its short name. */
export function plainPrompt(text: string): string {
  return parsePrompt(text).map((segment) => (segment.type === 'text' ? segment.text : refFallbackLabel(segment.ref))).join('');
}

/** One resolved reference: what it is now, or why it no longer resolves. */
export interface RefInfo {
  ref: PromptRef;
  ok: boolean;
  /** Short text for the chip. */
  label: string;
  /** One line for the hover card and the agent's table: full path, size, title, status. */
  detail?: string;
  /** Set when `ok` is false: why (the file is gone, no such branch). */
  problem?: string;
  /** Attachments: the picture or file, so the chip can show a thumbnail and the table can name its kind. */
  attachment?: { id: string; number: number; name: string; kind: 'image' | 'text' | 'document'; mime: string; size: number };
}

/** A reference the menu offers. */
export interface RefCandidate {
  ref: PromptRef;
  group: RefGroupId;
  label: string;
  detail?: string;
}

/**
 * Fuzzy match of `query` in `text`: null when the query's letters do not appear in order, otherwise a score where
 * higher is better. A prefix beats a word start beats a gap-ridden subsequence, shorter text beats longer.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 1000 - Math.min(t.length, 200);
  const at = t.indexOf(q);
  if (at >= 0) {
    const boundary = at === 0 || /[\s/\\._:#-]/.test(t[at - 1]!);
    return (boundary ? 800 : 600) - Math.min(at, 100) - Math.min(t.length, 100) / 10;
  }
  let position = 0;
  let score = 300;
  let previous = -2;
  for (const char of q) {
    const found = t.indexOf(char, position);
    if (found < 0) return null;
    if (found === previous + 1) score += 8;
    else if (found === 0 || /[\s/\\._:#-]/.test(t[found - 1]!)) score += 5;
    score -= Math.min(found - position, 20) * 0.5;
    previous = found;
    position = found + 1;
  }
  return score - Math.min(t.length, 100) / 10;
}

/**
 * Whether a word being typed clearly names a reference: at least three characters and a prefix of the label (or of
 * one of its path/word parts), so the quiet suggestions only appear when they are very likely right.
 */
export function clearlyMatches(word: string, label: string): boolean {
  const w = word.toLowerCase();
  if (w.length < 3) return false;
  const l = label.toLowerCase();
  if (l === w) return false;
  return l.startsWith(w);
}
