/**
 * The pure half of inline references in the composer: where a menu should open for the text before the caret, how a
 * chosen reference replaces what was typed, and the small text edits around attachments. The editor
 * (`PromptEditor.svelte`) owns the DOM; everything here works on the prompt text and caret offsets, so it is tested
 * without a browser. Offsets count the text with tokens written out (`⟦file:a.ts⟧` is 12 characters).
 */
import { REF_CLOSE, REF_GROUPS, REF_OPEN, mapRefs, parsePrompt, refToken, type PromptRef, type RefGroupId } from '@howlness/protocol';

export type Trigger =
  /** `/` typed at the start of a word: the menu opens and filters as the reader types. */
  | { kind: 'slash'; start: number; end: number; query: string; groups?: RefGroupId[] }
  /** A word of three letters or more being typed: a quiet suggestion, only when it clearly names something. */
  | { kind: 'word'; start: number; end: number; query: string };

const SLASH_MAX = 60;

/** Offsets covered by the references of `text`, so a trigger never opens inside one. */
function tokenSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let at = 0;
  for (const segment of parsePrompt(text)) {
    const length = segment.type === 'text' ? segment.text.length : segment.token.length;
    if (segment.type === 'ref') spans.push([at, at + length]);
    at += length;
  }
  return spans;
}

const insideToken = (spans: Array<[number, number]>, offset: number): boolean => spans.some(([from, to]) => offset > from && offset < to);

/** `files foo` narrows the menu to the Files group with the query `foo`; anything else is one plain query. */
export function narrowQuery(raw: string): { query: string; groups?: RefGroupId[] } {
  const space = raw.indexOf(' ');
  if (space <= 0) return { query: raw };
  const first = raw.slice(0, space).toLowerCase();
  const group = REF_GROUPS.find((entry) => entry.words.includes(first));
  return group ? { query: raw.slice(space + 1).trimStart(), groups: [group.id] } : { query: raw };
}

/** The menu or suggestion the text before `caret` asks for, or null. */
export function triggerAt(text: string, caret: number): Trigger | null {
  if (caret < 0 || caret > text.length) return null;
  const spans = tokenSpans(text);
  if (insideToken(spans, caret)) return null;
  // `/`: walk back over the query to a slash that starts a word.
  const line = text.lastIndexOf('\n', caret - 1) + 1;
  for (let at = caret - 1; at >= Math.max(line, caret - SLASH_MAX); at -= 1) {
    const char = text[at]!;
    if (char === REF_CLOSE || char === REF_OPEN) break;
    if (char !== '/') continue;
    const before = at === 0 ? '' : text[at - 1]!;
    if (before && !/\s/.test(before)) break;
    if (insideToken(spans, at)) break;
    const raw = text.slice(at + 1, caret);
    const next = text[caret];
    if (next && !/\s/.test(next) && next !== REF_OPEN) break;
    return { kind: 'slash', start: at, end: caret, ...narrowQuery(raw) };
  }
  // A word: letters, digits and path characters, ending at the caret.
  let start = caret;
  while (start > 0 && /[\w./\\-]/.test(text[start - 1]!)) start -= 1;
  const word = text.slice(start, caret);
  const next = text[caret];
  if (word.length < 3 || word.startsWith('/') || (next && !/\s/.test(next))) return null;
  if (insideToken(spans, start)) return null;
  return { kind: 'word', start, end: caret, query: word };
}

/**
 * The text and caret after the reader picks `ref` for `trigger`: the typed `/query` (or the word) becomes the token,
 * followed by a space unless one is already there.
 */
export function applyRef(text: string, trigger: Pick<Trigger, 'start' | 'end'>, ref: PromptRef): { text: string; caret: number } {
  const token = refToken(ref);
  const after = text.slice(trigger.end);
  const gap = after === '' || !/^\s/.test(after) ? ' ' : '';
  const next = `${text.slice(0, trigger.start)}${token}${gap}${after}`;
  return { text: next, caret: trigger.start + token.length + gap.length };
}

/** Inserts `token` at `caret`, with a space on either side where it would otherwise touch a word. */
export function insertToken(text: string, caret: number, token: string): { text: string; caret: number } {
  const at = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, at);
  const after = text.slice(at);
  const lead = before && !/\s$/.test(before) && !before.endsWith(REF_CLOSE) ? ' ' : '';
  const trail = after && /^\S/.test(after) && !after.startsWith(REF_OPEN) ? ' ' : after === '' ? ' ' : '';
  return { text: `${before}${lead}${token}${trail}${after}`, caret: before.length + lead.length + token.length + trail.length };
}

const SESSION_ID = /(?<![\w-])(?:howlness:(?:\/\/)?session\/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![\w-])/gi;
const SESSION_LINK_PREFIX = /^howlness:(?:\/\/)?session\//i;

/**
 * Writes every pasted session id that `isSession` recognises as a session reference, whether it came bare or as a
 * `howlness:session/<id>` link (also `howlness://session/<id>`, which older copies wrote): the whole thing becomes the
 * reference, never a leftover prefix. Other ids, links and tokens stay as they are.
 */
export function linkSessionIds(text: string, isSession: (id: string) => boolean): string {
  return parsePrompt(text)
    .map((segment) => (segment.type === 'ref'
      ? segment.token
      : segment.text.replace(SESSION_ID, (found) => {
        const id = found.replace(SESSION_LINK_PREFIX, '');
        const known = id.toLowerCase();
        return isSession(id) ? refToken({ kind: 'session', id }) : isSession(known) ? refToken({ kind: 'session', id: known }) : found;
      })))
    .join('');
}

/** Removes every reference to attachment `number` (the reader removed the attachment). */
export function dropAttachmentRefs(text: string, number: number): string {
  const id = String(number);
  let out = '';
  for (const segment of parsePrompt(text)) {
    if (segment.type === 'ref' && segment.ref.kind === 'att' && segment.ref.id === id) continue;
    out += segment.type === 'text' ? segment.text : segment.token;
  }
  return out.replace(/ {2,}/g, ' ');
}

/**
 * The range to cut when a chip at [start, end) is removed with its ×: the token, and the space on one side when the
 * chip sat between spaces (or ended a text that had one before it), so the sentence is left without a double space.
 */
export function chipRemoval(text: string, start: number, end: number): { start: number; end: number } {
  if (start > 0 && text[start - 1] === ' ' && (end >= text.length || text[end] === ' ')) return { start: start - 1, end };
  if (start === 0 && text[end] === ' ') return { start, end: end + 1 };
  return { start, end };
}

/** The numbers of the attachments a prompt mentions. */
export function mentionedAttachments(text: string): number[] {
  const found = new Set<number>();
  mapRefs(text, (ref) => {
    if (ref.kind === 'att' && /^\d+$/.test(ref.id)) found.add(Number(ref.id));
    return null;
  });
  return [...found].sort((a, b) => a - b);
}
