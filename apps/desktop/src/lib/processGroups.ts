import type { TimelineItem } from '@howlness/protocol';

/** One row of the chat: a plain timeline item, or a run of the agent's intermediate work that can be folded away. */
export type TimelineEntry =
  | { kind: 'item'; item: TimelineItem }
  | { kind: 'process'; id: string; items: TimelineItem[]; tools: number; thoughts: number; notes: number };

/** Which step groups the reader folded, by group id. Only their clicks write here. */
export type FoldOverrides = Readonly<Record<string, boolean>>;

const isProcess = (item: TimelineItem) => item.kind === 'thinking' || item.kind === 'tool' || item.kind === 'assistant';

/**
 * Folds the agent's intermediate work between two prompts into process groups. A turn runs from one user prompt to the
 * next; its last assistant message is the final output and stays out of every group, as does anything that needs the
 * reader (a question, an approval) or says what happened (sub-agents, errors, next steps). Thinking, tool calls and
 * earlier assistant messages before the final output form a group per uninterrupted run, so nothing is reordered.
 * Whether a group shows its steps is not part of this: it is the reader's fold state alone (see `isGroupFolded`).
 */
export function groupTimeline(items: readonly TimelineItem[]): TimelineEntry[] {
  const starts: number[] = [0];
  items.forEach((item, index) => { if (item.kind === 'user' && index > 0) starts.push(index); });

  const entries: TimelineEntry[] = [];
  starts.forEach((start, turn) => {
    const end = turn + 1 < starts.length ? starts[turn + 1] : items.length;
    const turnItems = items.slice(start, end);
    let finalAt = -1;
    turnItems.forEach((item, index) => { if (item.kind === 'assistant') finalAt = index; });
    const foldUntil = finalAt === -1 ? turnItems.length : finalAt;

    let run: TimelineItem[] = [];
    const flush = () => {
      if (run.length === 0) return;
      entries.push({
        kind: 'process',
        id: run[0].id,
        items: run,
        tools: run.filter((item) => item.kind === 'tool').length,
        thoughts: run.filter((item) => item.kind === 'thinking').length,
        notes: run.filter((item) => item.kind === 'assistant').length,
      });
      run = [];
    };
    turnItems.forEach((item, index) => {
      if (index < foldUntil && isProcess(item)) {
        run.push(item);
        return;
      }
      flush();
      entries.push({ kind: 'item', item });
    });
    flush();
  });
  return entries;
}

/**
 * Whether a group is folded. The reader's click always wins; without one the group follows `fallback`, which is true
 * only in the focus mode (a chosen reading style, so scrolling back is one line per turn) and false everywhere else.
 */
export function isGroupFolded(id: string, overrides: FoldOverrides, fallback = false): boolean {
  return overrides[id] ?? fallback;
}

/** The fold state after a click on a group's header: folded when it was open, open when it was folded. */
export function toggleGroupFold(id: string, overrides: FoldOverrides, fallback = false): FoldOverrides {
  return { ...overrides, [id]: !isGroupFolded(id, overrides, fallback) };
}

const TOOL_VERBS: Array<[RegExp, string]> = [
  [/^mcp__/, 'MCP'], [/bash|shell|power/, 'ran'], [/^(read|ls)/, 'read'],
  [/grep|find|glob|search/, 'searched'], [/edit|write|patch/, 'edited'], [/task|agent/, 'delegated'],
];

/** "read 4 · edited 2 · ran 3": which kinds of tool a group used, most used first. */
export function toolMix(entry: Extract<TimelineEntry, { kind: 'process' }>): string {
  const counts = new Map<string, number>();
  for (const item of entry.items) {
    if (item.kind !== 'tool') continue;
    const name = item.name.toLowerCase();
    const verb = TOOL_VERBS.find(([pattern]) => pattern.test(name))?.[1] ?? 'other';
    counts.set(verb, (counts.get(verb) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([verb, count]) => `${verb} ${count}`).join(' · ');
}

/** "3 tool calls · 2 thoughts · 1 note": what is inside a folded group. */
export function processSummary(entry: Extract<TimelineEntry, { kind: 'process' }>): string {
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const parts: string[] = [];
  if (entry.tools) parts.push(plural(entry.tools, 'tool call'));
  if (entry.thoughts) parts.push(plural(entry.thoughts, 'thought'));
  if (entry.notes) parts.push(plural(entry.notes, 'note'));
  return parts.join(' · ');
}
