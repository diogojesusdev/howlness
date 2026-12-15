import type { HookOutcomeKind, TimelineItem } from '@howlness/protocol';
import { toolSessions } from './related';

/**
 * How much of the agent's work the chat shows. Every step keeps the full history of tool calls: a mode changes how
 * densely it is drawn, never whether a tool call can be found again.
 * - focus: each turn's work is one folded line (counts, plus the tools used); open it to read the steps;
 * - full ("verbose" in the UI): nothing merged or hidden, reasoning, compactions and every hook row included.
 */
export type Density = 'focus' | 'full';

/**
 * Values older versions stored map onto the two levels. The retired middle level (`steps`, once `normal`) becomes
 * `full`, so nothing the reader used to see is hidden by the merge; the on/off verbose flag of the first version too.
 */
export function parseDensity(stored: string | null, legacyVerbose = false): Density {
  switch (stored) {
    case 'focus': case 'full': return stored;
    case 'quiet': return 'focus';
    case 'steps': case 'normal': case 'verbose': case 'detailed': return 'full';
    default: return legacyVerbose ? 'full' : 'focus';
  }
}

type ToolItem = Extract<TimelineItem, { kind: 'tool' }>;

/** Read-only lookups: when they succeed, the file or the hit is the whole story. */
const READ_ONLY = /^(read|grep|find|ls|glob)|_read|_search|_list/;

const isPending = (item: ToolItem) => item.ok === undefined && !item.resultText;

/** The kinds of tool call that merge with their neighbours of the same kind. */
export type MergeGroup = 'read' | 'run' | 'edit';

const RUNS = /^(bash|shell|power|run|exec)/;
const EDITS = /^(edit|write|apply_patch|multiedit|str_replace|create)/;

/** Which merge group a finished, successful tool call that opens no session card belongs to, if any. */
export function mergeGroup(item: TimelineItem): MergeGroup | null {
  if (item.kind !== 'tool' || item.ok !== true || isPending(item) || toolSessions(item)) return null;
  const name = item.name.toLowerCase();
  if (name.startsWith('mcp__')) return null;
  if (READ_ONLY.test(name)) return 'read';
  if (RUNS.test(name)) return 'run';
  if (EDITS.test(name)) return 'edit';
  return null;
}

/** A tool call that can be merged with its neighbours: a finished, successful read-only lookup that opens no session card. */
export function isMergeableRead(item: TimelineItem): item is ToolItem {
  return mergeGroup(item) === 'read';
}

/**
 * The hook outcomes the reader has to answer for: a refusal (the call did not run), a hook that broke or timed out (the
 * call went on without it), work sent back to the agent, and a question the hook put to the user. Everything else a hook
 * can do — pass, note, act, change the args, rewrite the answer, change nothing — leaves the thread as it stands, and the
 * tool card or the message already shows the result: those rows are the working history, not news.
 */
const TROUBLESOME: ReadonlySet<HookOutcomeKind> = new Set<HookOutcomeKind>(['denied', 'failed', 'redo', 'asked']);

/**
 * A hook row with nothing to answer for: no run is still going and none refused, failed, sent work back or asked the
 * user. Below `full` these are dropped with the reasoning; above it every row shows.
 */
export function isQuietHook(item: Extract<TimelineItem, { kind: 'hook' }>): boolean {
  return !item.runs.some((run) => run.state === 'running' || TROUBLESOME.has(run.outcome));
}

/**
 * Whether the mode drops a timeline row. Below `full` only the rows with nothing to answer for are dropped — reasoning,
 * compactions and the hook rows that only passed: tool calls, questions, approvals, sub-agents, errors, next steps and
 * session cards are never noise.
 */
export function isQuietItem(item: TimelineItem, density: Density): boolean {
  if (density === 'full') return false;
  if (item.kind === 'thinking' || item.kind === 'compaction') return true;
  return item.kind === 'hook' && isQuietHook(item);
}

/** One row of a step group as drawn: a plain item, or a run of consecutive successful calls of one kind shown as one line. */
export type StepRow =
  | { kind: 'item'; item: TimelineItem }
  | { kind: 'reads'; id: string; group: MergeGroup; tools: ToolItem[] };

/** Merges runs of two or more successful calls of the same kind (reads, commands, edits) into one row, unless the mode is `full`. */
export function stepRows(items: readonly TimelineItem[], density: Density): StepRow[] {
  const rows: StepRow[] = [];
  let run: ToolItem[] = [];
  let group: MergeGroup | null = null;
  const flush = () => {
    if (group && run.length >= 2) rows.push({ kind: 'reads', id: `${group}s:${run[0].id}`, group, tools: run });
    else for (const tool of run) rows.push({ kind: 'item', item: tool });
    run = [];
    group = null;
  };
  for (const item of items) {
    const kind = density === 'full' ? null : mergeGroup(item);
    if (kind && item.kind === 'tool') {
      if (group !== kind) flush();
      group = kind;
      run.push(item);
      continue;
    }
    flush();
    rows.push({ kind: 'item', item });
  }
  flush();
  return rows;
}

const args = (item: ToolItem): Record<string, unknown> =>
  (item.args && typeof item.args === 'object' ? item.args : {}) as Record<string, unknown>;

/** The file, command or query a tool call is about, one line, for a compact row. */
export function toolTarget(item: ToolItem): string {
  const value = args(item);
  const pick = ['path', 'file_path', 'file', 'command', 'pattern', 'query', 'url', 'expression']
    .map((key) => value[key]).find((entry): entry is string => typeof entry === 'string' && entry.length > 0);
  const text = pick ?? (typeof item.args === 'string' ? item.args : item.title);
  return (text ?? '').split('\n')[0].trim().slice(0, 120);
}

/** The last path segment of a target, so "apps/desktop/src/lib/density.ts" reads as "density.ts". */
export const baseName = (target: string) => target.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || target;

/** "Reading density.ts", "Running npm run check", "Searching for isQuietItem": what a running tool call is doing. */
export function toolActivity(item: ToolItem): string {
  const name = item.name.toLowerCase();
  const target = toolTarget(item);
  const verb = name.startsWith('mcp__') ? `Calling ${name.split('__').slice(1).join(' · ')}`
    : /bash|shell|power/.test(name) ? 'Running'
    : /^(read|ls)/.test(name) ? 'Reading'
    : /grep|find|glob|search/.test(name) ? 'Searching'
    : /edit|write|patch/.test(name) ? 'Editing'
    : /task|agent/.test(name) ? 'Delegating'
    : `Using ${item.name}`;
  const shown = /^(Reading|Editing)$/.test(verb) ? baseName(target) : target;
  return shown ? `${verb} ${shown}` : verb;
}

/**
 * What the agent is doing right now, for the live line under the thread: the tool still running (the newest one when
 * several are), else the reply being written, else the reasoning, else a plain "Working". Null when nothing runs.
 * `toolId` is that running call, so the strip can leave the line out while its own card is on screen.
 */
export function liveActivity(timeline: readonly TimelineItem[], opts: { running: boolean; replying: boolean; thinking: boolean }): { label: string; since?: string; toolId?: string } | null {
  if (!opts.running) return null;
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const item = timeline[index];
    if (item.kind === 'user') break;
    if (item.kind === 'tool' && isPending(item)) return { label: toolActivity(item), since: item.at, toolId: item.id };
  }
  if (opts.replying) return { label: 'Writing the reply' };
  if (opts.thinking) return { label: 'Thinking' };
  return { label: 'Working' };
}

/** "Read 4 files", "Ran 3 commands", "Edited 2 files": the one-line label of a merged run. */
export function readsLabel(tools: readonly ToolItem[], group: MergeGroup = 'read'): string {
  if (group === 'run') return `Ran ${tools.length} commands`;
  if (group === 'edit') return `Edited ${tools.length} files`;
  const files = tools.filter((tool) => /^read|^ls/.test(tool.name.toLowerCase())).length;
  const searches = tools.length - files;
  const parts: string[] = [];
  if (files) parts.push(`Read ${files} file${files === 1 ? '' : 's'}`);
  if (searches) parts.push(`${files ? 'ran ' : 'Ran '}${searches} search${searches === 1 ? '' : 'es'}`);
  return parts.join(', ');
}

/** The first few targets of a merged run: "density.ts, processGroups.ts, +2". */
export function readsPreview(tools: readonly ToolItem[], limit = 3, group: MergeGroup = 'read'): string {
  const names = tools
    .map((tool) => (group === 'run' ? toolTarget(tool).slice(0, 40) : baseName(toolTarget(tool))))
    .filter(Boolean);
  const shown = [...new Set(names)].slice(0, limit).join(', ');
  return names.length > limit ? `${shown}, +${names.length - limit}` : shown;
}

/** One row of the live strip: a thought, a note the agent wrote between tool calls, or a tool call. */
export interface LiveStep { id: string; kind: 'thought' | 'note' | 'tool'; text: string; state?: 'running' | 'ok' | 'failed'; }

const oneLine = (text: string, last = false) => {
  const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return (last ? lines.at(-1) : lines[0])?.slice(0, 160) ?? '';
};

/** A finished or running tool call as a short row: its name and what it is about ("bash npm run check"). */
export function toolSummary(item: ToolItem): string {
  const name = item.name.startsWith('mcp__') ? item.name.split('__').slice(1).join(' · ') : item.name;
  const target = toolTarget(item);
  return target ? `${name} ${/^(read|edit|write)/i.test(item.name) ? baseName(target) : target}` : name;
}

/**
 * The newest steps of the turn that is running, oldest first, for the strip pinned above the composer: reasoning, the
 * notes written between tool calls and the tool calls the thread is not drawing. The strip shows them at every density,
 * so verbose keeps the same at-a-glance history even though the thread draws the reasoning too. A tool call is only here while its step group
 * is folded (`drawnTools` holds the calls whose card is on screen), so an open group tells the whole story in the
 * thread. `thought` is the reasoning still streaming, shown as the newest row.
 */
export function liveSteps(
  timeline: readonly TimelineItem[],
  thought: string,
  opts: { drawnTools: ReadonlySet<string>; limit?: number },
): { steps: LiveStep[]; earlier: number } {
  const { drawnTools, limit = 4 } = opts;
  let from = 0;
  timeline.forEach((item, index) => { if (item.kind === 'user') from = index + 1; });
  const rows: LiveStep[] = [];
  for (const item of timeline.slice(from)) {
    if (item.kind === 'thinking' || item.kind === 'assistant') {
      const text = oneLine(item.text);
      if (text) rows.push({ id: item.id, kind: item.kind === 'thinking' ? 'thought' : 'note', text });
    } else if (item.kind === 'tool' && !drawnTools.has(item.id)) {
      rows.push({ id: item.id, kind: 'tool', text: toolSummary(item), state: isPending(item) ? 'running' : item.ok === false ? 'failed' : 'ok' });
    }
  }
  const streaming = oneLine(thought, true);
  if (streaming) rows.push({ id: 'streaming-thought', kind: 'thought', text: streaming, state: 'running' });
  return { steps: rows.slice(-limit), earlier: Math.max(0, rows.length - limit) };
}
