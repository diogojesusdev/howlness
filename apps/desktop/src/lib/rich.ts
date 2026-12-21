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
 * Split assistant markdown into plain-text segments and rich `howl-*` widgets.
 * Unclosed fences stay as text, so a streaming message still renders.
 */
export function parseRich(input: string): Segment[] {
  const lines = String(input ?? '').split(/\r?\n/);
  const segments: Segment[] = [];
  let text: string[] = [];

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
      const tag = TAG_OPEN.exec(line);
      const tagged = tag ? readTag(lines, index, tag) : null;
      if (!tag || !tagged || !drawable(tagged.block)) {
        text.push(line);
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
