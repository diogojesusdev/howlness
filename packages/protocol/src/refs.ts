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

export const REF_KINDS = ['file', 'folder', 'artifact', 'session', 'workspace', 'att', 'branch', 'commit', 'diff', 'change', 'spec', 'step', 'quote', 'agent', 'skill', 'model', 'hook', 'hookvar', 'secret'] as const;
export type RefKind = (typeof REF_KINDS)[number];

/** What a reference points at: its kind, and an id that is meaningful for that kind (see `REF_KIND_INFO`). */
export interface PromptRef {
  kind: RefKind;
  id: string;
}

export type RefGroupId = 'openspec' | 'scm' | 'files' | 'artifacts' | 'sessions' | 'workspaces' | 'secrets' | 'attachments' | 'agents' | 'skills' | 'models' | 'hooks';

export interface RefKindInfo {
  /** The menu group that offers it; null for a kind the menu never lists (a quote is made by the quote action). */
  group: RefGroupId | null;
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
  agent: { group: 'agents', noun: 'agent', id: 'agent id, the `preset` value of start_session (for example `developer` or `project:reviewer`)' },
  skill: { group: 'skills', noun: 'skill', id: 'skill name, an entry of the `skills` value of start_session' },
  model: { group: 'models', noun: 'model', id: 'model reference, the `model` value of start_session (`provider/model` or `copilot/model`)' },
  hook: { group: 'hooks', noun: 'agentic hook', id: 'hook id: the file name in ~/.howlness/customize/agentic-hooks without `.hook.md`, or a shipped hook id' },
  hookvar: { group: 'hooks', noun: 'hook value', id: 'a value the hook\'s trigger fills (`tool.args`, `reply`, …); in a hook prompt it is replaced by the value before the hook runs' },
  secret: { group: 'secrets', noun: 'secret', id: 'secret name (an uppercase environment variable name from this workspace\'s secrets, like GITHUB_TOKEN). The value is never part of the prompt: a session reads it as $NAME in its shell commands' },
  quote: { group: null, noun: 'quote', id: '`author|text` or `author#message|text`: who said it and the quoted text' },
};

/** The groups of the reference menu, in the order the menu shows them. */
export const REF_GROUPS: Array<{ id: RefGroupId; label: string; /** Words that narrow the menu to this group: `/files foo`. */ words: string[] }> = [
  { id: 'openspec', label: 'OpenSpec', words: ['openspec', 'spec', 'specs', 'change', 'changes', 'step', 'steps', 'task', 'tasks'] },
  { id: 'scm', label: 'Source control', words: ['scm', 'git', 'branch', 'branches', 'commit', 'commits', 'diff', 'diffs'] },
  { id: 'files', label: 'Files', words: ['file', 'files', 'folder', 'folders', 'path'] },
  { id: 'artifacts', label: 'Artifacts', words: ['artifact', 'artifacts'] },
  { id: 'sessions', label: 'Sessions', words: ['session', 'sessions', 'chat', 'chats'] },
  { id: 'workspaces', label: 'Workspaces', words: ['workspace', 'workspaces', 'repo', 'repos'] },
  { id: 'secrets', label: 'Secrets', words: ['secret', 'secrets', 'env', 'envvar', 'envvars', 'credential', 'credentials'] },
  { id: 'attachments', label: 'Attachments', words: ['att', 'attachment', 'attachments', 'image', 'images', 'paste'] },
  { id: 'agents', label: 'Agents', words: ['agent', 'agents', 'preset', 'presets'] },
  { id: 'skills', label: 'Skills', words: ['skill', 'skills'] },
  { id: 'models', label: 'Models', words: ['model', 'models', 'llm', 'llms'] },
  { id: 'hooks', label: 'Agentic hooks', words: ['hook', 'hooks', 'var', 'value'] },
];

export const REF_OPEN = '⟦';
export const REF_CLOSE = '⟧';

export function isRefKind(value: unknown): value is RefKind {
  return typeof value === 'string' && (REF_KINDS as readonly string[]).includes(value);
}

/** A line break is written `\n` and a backslash `\\`, so a quote of several lines is still one token on one line. */
function escapeId(id: string): string {
  return id.replace(/\r\n?/g, '\n').replace(/[\\⟧]/g, (char) => `\\${char}`).replace(/\n/g, '\\n');
}

function unescapeId(raw: string): string {
  return raw.replace(/\\([\\⟧n])/g, (_, char: string) => (char === 'n' ? '\n' : char));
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
    const id = unescapeId(match[2]!).trim();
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

/** The longest quote the composer keeps; the engine applies its own cap again before the agent reads it. */
export const QUOTE_LIMIT = 8000;
export const QUOTE_TRUNCATED = '[truncated]';

export interface Quote {
  /** Who wrote the quoted text: the user or the agent. */
  author: 'you' | 'agent';
  /** The timeline item it came from, when the quote was taken from the thread, so a click can scroll back to it. */
  source?: string;
  text: string;
}

/** The reference for a quote. A text over `QUOTE_LIMIT` is cut with a visible marker, never silently. */
export function quoteRef(quote: Quote): PromptRef {
  const text = quote.text.trim();
  const kept = text.length > QUOTE_LIMIT ? `${text.slice(0, QUOTE_LIMIT).trimEnd()}\n${QUOTE_TRUNCATED}` : text;
  const head = quote.source ? `${quote.author}#${quote.source.replace(/[|\s]/g, '')}` : quote.author;
  return { kind: 'quote', id: `${head}|${kept}` };
}

/** The longest note the user can attach to one quote. */
export const QUOTE_NOTE_LIMIT = 4000;

/**
 * A quote sent with a message (the strip above the composer): the quoted text, what the user says about it, and,
 * for a passage of the thread, who wrote it and which timeline item it came from. File, artifact and check quotes
 * carry their own head in `text` (a file path and its lines, an artifact title).
 */
export interface MessageQuote {
  text: string;
  /** The user's note on this quote: it belongs to this excerpt alone. */
  note?: string;
  author?: Quote['author'];
  source?: string;
}

/** The `source` of a passage quoted from My notes: it opens the notes, not a message of the thread. */
export const MY_NOTES_QUOTE = 'my-notes';

/** A quote as a message stores it: older messages hold the quoted text only. */
export type SentQuote = string | MessageQuote;

/** A stored quote in its structured form; an older bare string is a quote without a note. */
export function messageQuote(quote: SentQuote): MessageQuote {
  if (typeof quote === 'string') return { text: quote };
  const out: MessageQuote = { text: String(quote.text ?? '') };
  const note = typeof quote.note === 'string' ? quote.note.trim() : '';
  if (note) out.note = note;
  if (quote.author === 'you' || quote.author === 'agent') out.author = quote.author;
  if (typeof quote.source === 'string' && quote.source) out.source = quote.source;
  return out;
}

/**
 * The quotes of a request body, checked: each a string or `{ text, note?, author?, source? }` with a non-empty text.
 * Null when the value is not such a list (the caller refuses it); notes over `QUOTE_NOTE_LIMIT` are cut.
 */
export function readQuotes(value: unknown): SentQuote[] | null {
  if (value == null) return [];
  if (!Array.isArray(value)) return null;
  const out: SentQuote[] = [];
  for (const item of value) {
    if (typeof item === 'string') { out.push(item); continue; }
    if (!item || typeof item !== 'object' || typeof (item as MessageQuote).text !== 'string') return null;
    const raw = item as MessageQuote;
    if (raw.note != null && typeof raw.note !== 'string') return null;
    const quote = messageQuote(raw);
    if (quote.note && quote.note.length > QUOTE_NOTE_LIMIT) quote.note = quote.note.slice(0, QUOTE_NOTE_LIMIT);
    out.push(quote.note || quote.author || quote.source ? quote : quote.text);
  }
  return out;
}

/** The parts of a quote reference's id; an id that does not parse reads as a quote by the agent. */
export function parseQuote(id: string): Quote {
  const bar = id.indexOf('|');
  const head = bar > 0 ? id.slice(0, bar) : '';
  const text = bar > 0 ? id.slice(bar + 1) : id;
  const [who, source] = head.split('#');
  return { author: who === 'you' ? 'you' : 'agent', ...(source ? { source } : {}), text };
}

/** The text with every quote token written out as the `> ` lines it stands for, so quoting a message that holds a quote does not nest tokens. */
export function inlineQuotes(text: string): string {
  return parsePrompt(text)
    .map((segment) => (segment.type === 'ref' && segment.ref.kind === 'quote'
      ? parseQuote(segment.ref.id).text.split('\n').map((line) => `> ${line}`).join('\n')
      : segment.type === 'text' ? segment.text : segment.token))
    .join('');
}

/** One line of a quote for a chip or a title: line breaks and runs of spaces become single spaces, cut at `max`. */
export function quotePreview(text: string, max = 48): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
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
    case 'quote': {
      const quote = parseQuote(ref.id);
      return `“${quotePreview(quote.text, 40)}”`;
    }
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
