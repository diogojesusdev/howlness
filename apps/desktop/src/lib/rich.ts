export type RichKind = 'code' | 'tasks' | 'details' | 'diff' | 'tabs' | 'refs' | 'status';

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

/** `mai-` is the old prefix: sessions saved before the rename still draw. */
const OPEN = /^\s*(`{3,}|~{3,})\s*(?:howl|mai)-(code|tasks|details|diff|tabs|refs|status)\s*$/;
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
      text.push(lines[index] ?? '');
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
    flush();
    segments.push({ type: 'block', block: toBlock(kind, body) });
    index = cursor;
  }
  flush();
  return segments;
}

function toBlock(kind: RichKind, body: string[]): RichBlock {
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
