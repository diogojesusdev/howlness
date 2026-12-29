import { orchestrationPattern } from '@howlness/protocol';

export type RichKind = 'code' | 'tasks' | 'details' | 'diff' | 'tabs' | 'refs' | 'status' | 'approach';

export interface RichBlock {
  kind: RichKind;
  meta: Record<string, string>;
  body: string;
}

export type Segment = { type: 'text'; text: string } | { type: 'block'; block: RichBlock };

export interface TaskItem {
  id: string;
  title: string;
  state: 'open' | 'done' | 'doing' | 'blocked';
  details: string[];
}

export interface TaskGroup {
  name: string;
  items: TaskItem[];
}

export interface TabPane {
  title: string;
  body: string;
}

const OPEN = /^\s*(`{3,}|~{3,})\s*howl-(code|tasks|details|diff|tabs|refs|status|approach)\s*$/;
/** Models sometimes write `<howl-tabs title="x">…</howl-tabs>` instead of a fence: accepted as the same block. */
const TAG_OPEN = /<howl-(code|tasks|details|diff|tabs|refs|status|approach)((?:\s+[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))*)\s*>/i;
const TAG_ATTR = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/g;
const CLOSE = (char: string, length: number) => new RegExp(`^\\s*${char}{${length},}\\s*$`);

/**
 * Models also write the GitHub form of a collapsed section, `<details><summary>Technical details</summary>…</details>`.
 * It is drawn as the same `details` block, but only as a whole element that starts a line, outside code, and with at
 * most the `open` attribute; anything else stays text. The chat's markdown never turns raw HTML into elements.
 */
const DETAILS_OPEN = /^ {0,3}<details(\s+open)?\s*>/i;
const DETAILS_TOKEN = /<details(?:\s[^>]*)?>|<\/details\s*>/gi;
const SUMMARY = /^\s*<summary\s*>([\s\S]*?)<\/summary\s*>/i;
const GENERIC_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

type CodeFence = { char: string; length: number } | null;

/** The code fence a line leaves open: a line that opens one starts it, a matching closing line ends it. */
function fenceAfter(fence: CodeFence, line: string): CodeFence {
  const match = GENERIC_FENCE.exec(line);
  if (!match) return fence;
  const marker = match[1]!;
  if (fence) {
    return marker[0] === fence.char && marker.length >= fence.length && !match[2]!.trim() ? null : fence;
  }
  // A backtick fence's info string cannot hold a backtick (otherwise the line is inline code).
  return marker[0] === '`' && match[2]!.includes('`') ? null : { char: marker[0]!, length: marker.length };
}

/**
 * Split assistant markdown into plain-text segments and rich `howl-*` widgets.
 * Unclosed fences stay as text, so a streaming message still renders.
 */
export function parseRich(input: string): Segment[] {
  const lines = String(input ?? '').split(/\r?\n/);
  const segments: Segment[] = [];
  let text: string[] = [];
  let code: CodeFence = null;

  const flush = () => {
    if (text.length === 0) return;
    const value = text.join('\n');
    if (value.trim()) segments.push({ type: 'text', text: value });
    text = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const opening = OPEN.exec(lines[index] ?? '');
    if (!opening) {
      const line = lines[index] ?? '';
      code = fenceAfter(code, line);
      const tag = TAG_OPEN.exec(line);
      const tagged = tag ? readTag(lines, index, tag) : null;
      if (!tag || !tagged || !drawable(tagged.block)) {
        const details = !code ? readDetails(lines, index) : null;
        if (!details) {
          text.push(line);
          continue;
        }
        flush();
        segments.push({ type: 'block', block: details.block });
        index = details.end;
        if (details.after.trim()) text.push(details.after);
        continue;
      }
      const before = line.slice(0, tag.index);
      if (before.trim()) text.push(before);
      flush();
      segments.push({ type: 'block', block: tagged.block });
      index = tagged.end;
      if (tagged.after.trim()) text.push(tagged.after);
      continue;
    }
    const fence = opening[1]!;
    const kind = opening[2] as RichKind;
    const body: string[] = [];
    let closed = false;
    let cursor = index + 1;
    for (; cursor < lines.length; cursor += 1) {
      if (CLOSE(fence[0]!, fence.length).test(lines[cursor] ?? '')) {
        closed = true;
        break;
      }
      body.push(lines[cursor] ?? '');
    }
    if (!closed) {
      text.push(lines[index] ?? '');
      continue;
    }
    const block = toBlock(kind, body);
    if (!drawable(block)) {
      // An approach block without a known pattern stays plain code (the fence and its body), never a broken card.
      text.push(...lines.slice(index, cursor + 1));
      index = cursor;
      continue;
    }
    flush();
    segments.push({ type: 'block', block });
    index = cursor;
  }
  flush();
  return segments;
}

/**
 * The segments an assistant message draws itself: a `refs` block is collected for the end of the turn instead (see
 * `turnRefs.ts`), so it never sits inline in the middle of the reply.
 */
export function inlineSegments(input: string): Segment[] {
  return parseRich(input).filter((segment) => !(segment.type === 'block' && segment.block.kind === 'refs'));
}

/**
 * The `details` block of a `<details>` element that opens on `lines[index]`, with the text left after its closing tag;
 * null while unclosed or when its `<summary>` is broken, so a streaming or malformed reply stays visible as text.
 */
function readDetails(lines: string[], index: number): { block: RichBlock; end: number; after: string } | null {
  const open = DETAILS_OPEN.exec(lines[index] ?? '');
  if (!open) return null;
  const inner: string[] = [];
  let depth = 1;
  let fence: CodeFence = null;
  for (let cursor = index; cursor < lines.length; cursor += 1) {
    let piece = lines[cursor] ?? '';
    if (cursor === index) piece = piece.slice(open[0].length);
    else {
      const inCode = fence !== null;
      fence = fenceAfter(fence, piece);
      if (inCode || fence) {
        inner.push(piece);
        continue;
      }
    }
    // Inline code may show a tag as an example, so it is blanked before tags are counted.
    const scan = piece.replace(/`[^`\n]*`/g, (span) => ' '.repeat(span.length));
    for (const token of scan.matchAll(DETAILS_TOKEN)) {
      depth += token[0][1] === '/' ? -1 : 1;
      if (depth > 0) continue;
      inner.push(piece.slice(0, token.index));
      const summary = SUMMARY.exec(inner.join('\n'));
      const rest = inner.join('\n').slice(summary?.[0].length ?? 0);
      if (!summary && /^\s*<summary/i.test(rest)) return null;
      const meta: Record<string, string> = { title: summaryTitle(summary?.[1] ?? '') };
      if (open[1]) meta.open = 'true';
      const body = rest.replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
      return { block: { kind: 'details', meta, body }, end: cursor, after: piece.slice(token.index + token[0].length) };
    }
    inner.push(piece);
  }
  return null;
}

/** A `<summary>` as plain title text: tags dropped, entities decoded, a wrapping `**` removed. */
function summaryTitle(summary: string): string {
  const title = summary
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(\*\*|__)(.+)\1$/, '$2')
    .trim();
  return title || 'Details';
}

/** The block of a `<howl-kind>` tag opened on `lines[index]`, with the text left after its closing tag; null while unclosed. */
function readTag(lines: string[], index: number, tag: RegExpExecArray): { block: RichBlock; end: number; after: string } | null {
  const kind = tag[1]!.toLowerCase() as RichKind;
  const close = new RegExp(`</howl-${kind}\\s*>`, 'i');
  const first = (lines[index] ?? '').slice(tag.index + tag[0].length);
  const body: string[] = [];
  let piece = first;
  for (let cursor = index; cursor < lines.length; cursor += 1) {
    if (cursor > index) piece = lines[cursor] ?? '';
    const end = close.exec(piece);
    if (end) {
      if (piece.slice(0, end.index).trim() || body.length === 0) body.push(piece.slice(0, end.index));
      const block = toBlock(kind, body.length && !body[0]!.trim() ? body.slice(1) : body);
      for (const attr of tag[2]!.matchAll(TAG_ATTR)) {
        const key = attr[1]!.toLowerCase();
        if (!(key in block.meta)) block.meta[key] = attr[2] ?? attr[3] ?? attr[4] ?? '';
      }
      return { block, end: cursor, after: piece.slice(end.index + end[0].length) };
    }
    body.push(piece);
  }
  return null;
}

/** A block the app can draw: an approach block needs a pattern id the protocol catalog knows; anything else stays text. */
function drawable(block: RichBlock): boolean {
  if (block.kind !== 'approach') return true;
  return orchestrationPattern(block.meta.pattern) !== null;
}

function toBlock(kind: RichKind, body: string[]): RichBlock {
  // An approach block is a pattern id and a reason: keys alone (no `---`), keys before `---`, or keys followed
  // directly by a plan body all read the same.
  if (kind === 'approach') {
    const sep = body.findIndex((line) => line.trim() === '---');
    const meta: Record<string, string> = {};
    if (sep >= 0) {
      for (const line of body.slice(0, sep)) {
        const match = /^\s*([\w-]+)\s*:\s*(.+?)\s*$/.exec(line);
        if (match) meta[match[1]!.toLowerCase()] = match[2]!;
      }
      return { kind, meta, body: body.slice(sep + 1).join('\n').replace(/\s+$/, '') };
    }
    let start = 0;
    for (; start < body.length; start += 1) {
      const match = /^\s*(pattern|why)\s*:\s*(.+?)\s*$/.exec(body[start] ?? '');
      if (!match) break;
      meta[match[1]!.toLowerCase()] = match[2]!;
    }
    return { kind, meta, body: body.slice(start).join('\n').replace(/\s+$/, '') };
  }
  // A refs block may have its meta lines (at least `title:`) with or without a `---` separator; reference lines
  // themselves look like `file: ...`, so an unseparated block stops at the first reference kind.
  if (kind === 'refs') {
    const separator = body.findIndex((line) => line.trim() === '---');
    const meta: Record<string, string> = {};
    const metaLine = (line: string) => /^\s*([\w-]+)\s*:\s*(.+?)\s*$/.exec(line);
    if (separator >= 0) {
      for (const line of body.slice(0, separator)) {
        const match = metaLine(line);
        if (match) meta[match[1]!.toLowerCase()] = match[2]!;
      }
      return { kind, meta, body: body.slice(separator + 1).join('\n').replace(/\s+$/, '') };
    }
    const refKinds = new Set(['file', 'session', 'change', 'artifact', 'pr', 'jira', 'task', 'settings']);
    let start = 0;
    for (; start < body.length; start += 1) {
      const line = body[start] ?? '';
      if (!line.trim()) continue;
      const match = metaLine(line);
      if (!match) break;
      const key = match[1]!.toLowerCase();
      if (refKinds.has(key)) break;
      meta[key] = match[2]!;
    }
    return { kind, meta, body: body.slice(start).join('\n').replace(/\s+$/, '') };
  }
  // A status block is only keys: no `---` needed.
  const separator = kind === 'status' ? body.length : body.findIndex((line) => line.trim() === '---');
  const metaLines = separator >= 0 ? body.slice(0, separator) : [];
  const content = separator >= 0 ? body.slice(separator + 1) : body;
  const meta: Record<string, string> = {};
  for (const line of metaLines) {
    const match = /^\s*([\w-]+)\s*:\s*(.+?)\s*$/.exec(line);
    if (match) meta[match[1]!.toLowerCase()] = match[2]!;
  }
  return { kind, meta, body: content.join('\n').replace(/\s+$/, '') };
}

/** `- [ ] 1.1 Title` items, optional `## Group` headings and indented detail lines. */
export function parseTasks(body: string): TaskGroup[] {
  const groups: TaskGroup[] = [{ name: '', items: [] }];
  let current: TaskItem | null = null;
  for (const line of String(body ?? '').split(/\r?\n/)) {
    const group = /^##\s+(.+)$/.exec(line);
    if (group) {
      groups.push({ name: group[1]!.trim(), items: [] });
      current = null;
      continue;
    }
    const item = /^(\s*)[-*]\s*\[( |x|X|~|!)\]\s*(?:([\w.-]+)\s+)?(.*)$/.exec(line);
    if (item && !item[1]) {
      const mark = item[2]!.toLowerCase();
      current = {
        id: item[3] ?? '',
        title: item[4] ?? '',
        state: mark === 'x' ? 'done' : mark === '~' ? 'doing' : mark === '!' ? 'blocked' : 'open',
        details: [],
      };
      groups[groups.length - 1]!.items.push(current);
      continue;
    }
    if (current && /^\s+/.test(line) && line.trim()) current.details.push(line.trim());
  }
  return groups.filter((group) => group.items.length > 0 || group.name);
}

export function parseTabs(body: string): TabPane[] {
  const tabs: TabPane[] = [];
  let current: TabPane | null = null;
  for (const line of String(body ?? '').split(/\r?\n/)) {
    const heading = /^===\s+(.+)$/.exec(line);
    if (heading) {
      current = { title: heading[1]!.trim(), body: '' };
      tabs.push(current);
      continue;
    }
    if (!current) {
      current = { title: 'Tab', body: '' };
      tabs.push(current);
    }
    current.body += `${line}\n`;
  }
  return tabs.map((tab) => ({ ...tab, body: tab.body.trim() })).filter((tab) => tab.body || tab.title);
}

/** `path/to/file.ts:10-40` from the `file:` key of a howl-code block. */
export function parseFileRange(value: string): { path: string; from: number | null; to: number | null } {
  const match = /^(.*?)(?::(\d+)(?:-(\d+))?)?$/.exec(String(value ?? '').trim());
  return {
    path: (match?.[1] ?? '').trim(),
    from: match?.[2] ? Number(match[2]) : null,
    to: match?.[3] ? Number(match[3]) : null,
  };
}

export function sliceLines(content: string, from: number | null, to: number | null): string {
  if (from === null) return content;
  const lines = content.split(/\r?\n/);
  const start = Math.max(0, from - 1);
  const end = to === null ? start + 1 : Math.max(start + 1, to);
  return lines.slice(start, end).join('\n');
}
