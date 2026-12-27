import type { TimelineItem } from '@howlness/protocol';
import { fmtDuration } from './format';

/**
 * One row of the chat: a plain timeline item, or a run of the agent's working steps that folds away. `answer` marks an
 * item of the turn's final answer; `label` is set on the first one when work precedes it, so the reader sees a divider.
 */
export type TimelineEntry =
  | { kind: 'item'; item: TimelineItem; answer?: { label: boolean } }
  | {
    kind: 'process'; id: string; items: TimelineItem[]; tools: number; thoughts: number; notes: number;
    /** Wall time of the run in ms, from its first step to the step after it (the answer) or the end of its last tool. */
    ms: number;
    /** The turn is still running, so this group is open and its header says "Working". */
    live: boolean;
    /** Still being worked on: the newest group of a running turn. Earlier groups of that turn are done. */
    active: boolean;
  };

/** Which step groups the reader folded, by group id. Only their clicks write here. */
export type FoldOverrides = Readonly<Record<string, boolean>>;

const isProcess = (item: TimelineItem) => item.kind === 'thinking' || item.kind === 'tool' || item.kind === 'assistant';

/**
 * Splits one turn (a prompt and everything the agent did for it) into its working steps and its final answer. The
 * answer is the assistant text after the turn's last tool call, or the only text when no tool ran; everything before it
 * is process, narration between tools included. A running turn has no answer yet (its latest text may still be followed
 * by a tool) unless it has offered next steps, and neither has a turn that stopped on a tool call.
 */
/**
 * Tools that only label, annotate or record state for the turn: a reply written before one of them is still the
 * answer, even when the model then adds a short line after it.
 */
const BOOKKEEPING_TOOLS = new Set([
  'suggest_next_steps', 'report_outcome', 'set_session_emoji', 'rename_session', 'todo_write', 'todo_tick', 'set_goal',
  'record_decision', 'record_correction', 'glossary_set',
  'memory_save', 'memory_update', 'memory_delete', 'user_memory_save', 'user_memory_update',
]);

/** Copilot sessions reach the engine's tools through its MCP server, as `mcp__howlness__<tool>` or `howlness-<tool>`. */
const isBookkeeping = (name: string) =>
  BOOKKEEPING_TOOLS.has(/^(?:mcp__)?howlness(?:__|-|\/|\()([A-Za-z0-9_]+)\)?$/i.exec(name.trim())?.[1] ?? name);

/**
 * Whether the second reply repeats the first: the same text, or a close rewrite of it (a fixed typo, a reworded
 * sentence, a restated full answer). A model that wrote its answer and called suggest_next_steps sometimes writes the
 * whole answer again after the tool returns; a short recap or a new answer shares far fewer words. The engine keeps one
 * row for the same repeat when it can (`repeatsReply` in apps/engine/src/sessions.ts); this also folds transcripts
 * written before it.
 */
export function repeatsReply(previous: string, next: string): boolean {
  const a = previous.trim();
  const b = next.trim();
  if (!a || !b) return false;
  if (a === b) return true;
  const words = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const left = words(a);
  const right = words(b);
  if (Math.min(left.size, right.size) < 8) return false;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  const overlap = shared / Math.max(left.size, right.size);
  const length = Math.min(a.length, b.length) / Math.max(a.length, b.length);
  return overlap >= 0.75 && length >= 0.8;
}

const NONE_LATEST: ReadonlyMap<string, string> = new Map();

/**
 * Answer replies that repeat an earlier one: the later copy is hidden and the first keeps the latest wording, so the
 * answer stays where the reply was first written (before the bookkeeping call) and is shown once.
 */
function repeatedReplies(answer: readonly TimelineItem[]): { hidden: Set<string>; latest: Map<string, string> } {
  const hidden = new Set<string>();
  const latest = new Map<string, string>();
  const kept: Array<{ id: string; text: string }> = [];
  for (const item of answer) {
    if (item.kind !== 'assistant' || !item.text.trim()) continue;
    const earlier = kept.find((reply) => repeatsReply(reply.text, item.text));
    if (!earlier) {
      kept.push({ id: item.id, text: item.text });
      continue;
    }
    hidden.add(item.id);
    earlier.text = item.text;
    latest.set(earlier.id, item.text);
  }
  return { hidden, latest };
}

/**
 * The agent's first text after a message that joined its running turn (ADR-0053). It answers that message, so it stays
 * open even when the work goes on after it: folded with the steps, a quick question would look unanswered.
 */
function midTaskReply(items: readonly TimelineItem[]): string | null {
  const [prompt] = items;
  if (prompt?.kind !== 'user' || !prompt.midTask) return null;
  return items.find((item) => item.kind === 'assistant' && item.text.trim())?.id ?? null;
}

export function splitTurn(items: readonly TimelineItem[], running = false): ReturnType<typeof splitWork> {
  const split = splitWork(items, running);
  const reply = midTaskReply(items);
  return reply && split.process.some((item) => item.id === reply) ? { ...split, lifted: new Set([...split.lifted, reply]) } : split;
}

function splitWork(items: readonly TimelineItem[], running: boolean): { process: TimelineItem[]; answer: TimelineItem[]; lifted: ReadonlySet<string>; repeated: ReadonlySet<string>; latest: ReadonlyMap<string, string> } {
  let lastTool = -1;
  let wrappedUp = false;
  items.forEach((item, index) => {
    if (item.kind !== 'tool') return;
    if (!isBookkeeping(item.name)) { lastTool = index; wrappedUp = false; } else if (/suggest_next_steps$/.test(item.name)) wrappedUp = true;
  });
  // A running turn has no answer yet, except once the agent has offered next steps: that is how it wraps up, so the
  // reply it wrote is the answer now rather than a muted note until the turn's last model call returns.
  if (running && !wrappedUp) return { process: items.slice(), answer: [], lifted: NONE, repeated: NONE, latest: NONE_LATEST };
  const first = items.findIndex((item, index) => index > lastTool && item.kind === 'assistant');
  if (first === -1) return { process: items.slice(), answer: [], lifted: NONE, repeated: NONE, latest: NONE_LATEST };
  const process = items.slice(0, first);
  const answer = items.slice(first);
  const repeats = repeatedReplies(answer);
  return { process, answer, lifted: liftedProse(process, answer), repeated: repeats.hidden, latest: repeats.latest };
}

const NONE: ReadonlySet<string> = new Set();

/** The text of a message without its markup, whitespace squeezed: what length and "is this a real answer" are judged on. */
const plain = (text: string) => String(text ?? '').replace(/[*_`#>|]+/g, ' ').replace(/\s+/g, ' ').trim();
const STRUCTURE = /^\s*(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|\||```|~~~)/m;
/** A message that points the reader back at one written earlier, so it cannot be read alone. */
export const REFERS_BACK = /\b(?:above|earlier|as (?:stated|mentioned|said|noted|described|shown)|(?:previous|prior|last) (?:message|answer|reply|response|summary))\b/i;

/** The shortest message that counts as real content, and the shortest one that does when it is a list, table or code. */
export const SUBSTANTIVE_MIN = 200;
export const STRUCTURED_MIN = 80;

/**
 * Whether a message is a result rather than a lead-in such as "I'm going to check git status first.": about two
 * sentences of text (`SUBSTANTIVE_MIN` characters), or a shorter one built as a list, table, heading or code block.
 */
export function isSubstantiveProse(text: string): boolean {
  const length = plain(text).length;
  return length >= SUBSTANTIVE_MIN || (length >= STRUCTURED_MIN && STRUCTURE.test(String(text ?? '')));
}

/**
 * The prose a turn wrote before its final answer that the reader still has to see. When the final answer is thin (not
 * `isSubstantiveProse`, or it points back with "above"), the substantive message before it is the real result: the
 * last such message and the ones just before it with no tool call between stay open instead of folding into the
 * working steps. Lead-ins stay folded, and so does everything when the final answer stands on its own.
 */
export function liftedProse(process: readonly TimelineItem[], answer: readonly TimelineItem[]): ReadonlySet<string> {
  const final = answer.filter((item) => item.kind === 'assistant').map((item) => item.text).join('\n');
  if (!final.trim() || (isSubstantiveProse(final) && !REFERS_BACK.test(final))) return NONE;
  const lifted = new Set<string>();
  for (let index = process.length - 1; index >= 0; index -= 1) {
    const item = process[index];
    if (item.kind === 'tool' && !isBookkeeping(item.name)) {
      if (lifted.size) break;
      continue;
    }
    if (item.kind === 'assistant' && isSubstantiveProse(item.text)) lifted.add(item.id);
  }
  return lifted.size ? lifted : NONE;
}

/** The longest the muted lead line of a step group may be, however wordy the model. */
export const LEAD_MAX = 160;

/**
 * One short line out of a note the agent wrote before a tool call: its first sentence, markup stripped, cut at
 * `LEAD_MAX` characters with an ellipsis. Tables, code and headings-only text give nothing. Never more than a line.
 */
export function leadLine(text: string, max = LEAD_MAX): string {
  let line = '';
  for (const raw of String(text ?? '').split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^(```|~~~|\||---|===|<)/.test(trimmed)) return '';
    line = trimmed.replace(/^(?:[#>*+-]+\s+|\d+[.)]\s+)/, '').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();
    if (line) break;
  }
  if (!line) return '';
  const sentence = /^.+?[.!?:](?=\s|$)/.exec(line)?.[0] ?? line;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}

/**
 * The compact (focus) view of a timeline: in every turn only its answer keeps its assistant text, and the notes the
 * agent wrote on the way are dropped from the thread, each one remembered as a one-line `leads` entry keyed by the
 * next row that stays (the step group that note introduced shows it). The answer is everything `splitTurn` says
 * (all the text after the last real tool call, in order); a running turn, or one that ended on a tool call, keeps
 * its last text.
 */
export function focusView(items: readonly TimelineItem[], running = false): { items: TimelineItem[]; leads: Map<string, string> } {
  const starts: number[] = [0];
  items.forEach((item, index) => { if (item.kind === 'user' && index > 0) starts.push(index); });
  const keep = new Set<string>();
  const dropped = new Set<string>();
  const repeated = new Set<string>();
  const latestText = new Map<string, string>();
  starts.forEach((start, turn) => {
    const turnItems = items.slice(start, turn + 1 === starts.length ? items.length : starts[turn + 1]);
    const live = running && turn + 1 === starts.length;
    const split = splitTurn(turnItems, live);
    const { answer, lifted, latest } = split;
    for (const id of split.repeated) repeated.add(id);
    for (const [id, text] of latest) latestText.set(id, text);
    const answers = [...turnItems.filter((item) => lifted.has(item.id)), ...answer.filter((item) => item.kind === 'assistant' && !split.repeated.has(item.id))];
    const lastText = turnItems.filter((item) => item.kind === 'assistant').slice(-1);
    const kept = answer.length ? answers : [...answers, ...lastText];
    for (const item of kept) keep.add(item.id);
    for (const item of turnItems) if (item.kind === 'assistant' && !keep.has(item.id) && !split.repeated.has(item.id)) dropped.add(item.id);
  });
  const out: TimelineItem[] = [];
  const leads = new Map<string, string>();
  let pending = '';
  for (const item of items) {
    // A reply the model wrote again after a bookkeeping call: the later copy is hidden, with no lead line, and the
    // reply that stands shows the latest wording.
    if (repeated.has(item.id)) continue;
    if (dropped.has(item.id)) {
      const line = item.kind === 'assistant' ? leadLine(item.text) : '';
      if (line && !pending) pending = line;
      continue;
    }
    if (item.kind === 'user') pending = '';
    if (pending && item.kind === 'tool') { leads.set(item.id, pending); pending = ''; }
    const text = item.kind === 'assistant' ? latestText.get(item.id) : undefined;
    if (text === undefined || item.kind !== 'assistant') {
      out.push(item);
      continue;
    }
    out.push({ ...item, text });
  }
  return { items: out, leads };
}

const toMs = (at: string) => { const ms = Date.parse(at); return Number.isFinite(ms) ? ms : null; };

/** How long a run of steps took: its first step to whatever came next, or to the end of its last tool call. */
function runMs(run: readonly TimelineItem[], next: TimelineItem | undefined): number {
  const start = toMs(run[0].at);
  const last = run[run.length - 1];
  const tail = last.kind === 'tool' && last.durationMs ? last.durationMs : 0;
  const end = next ? toMs(next.at) : (toMs(last.at) ?? 0) + tail;
  return start === null || end === null ? 0 : Math.max(0, end - start);
}

/**
 * Groups each turn into process groups and a final answer. A turn runs from one user prompt to the next; `splitTurn`
 * says where its work ends. Work forms a group per uninterrupted run, so nothing is reordered, and anything that needs
 * the reader (a question, an approval) or says what happened (sub-agents, errors, next steps) stays a plain row.
 * `running` is true while the newest turn is still going; that turn's groups are `live`. Whether a group shows its
 * steps is the reader's fold state alone (see `isGroupFolded`). With `quietBookkeeping`, a run that holds nothing but
 * finished bookkeeping calls (the next-step check every reply ends with, a goal or a todo tick) draws no "Worked for…
 * 1 step" line of its own: it is not work the reader needs to open, and the plan, the next steps and the live line
 * already show what those calls did. The calls stay in the history, and the verbose view still shows them.
 */
export function groupTimeline(items: readonly TimelineItem[], running = false, quietBookkeeping = false): TimelineEntry[] {
  const starts: number[] = [0];
  items.forEach((item, index) => { if (item.kind === 'user' && index > 0) starts.push(index); });

  const entries: TimelineEntry[] = [];
  starts.forEach((start, turn) => {
    const last = turn + 1 === starts.length;
    const end = last ? items.length : starts[turn + 1];
    const turnItems = items.slice(start, end);
    const live = running && last;
    const { process, answer, lifted, repeated, latest } = splitTurn(turnItems, live);
    // The answer is a suffix of the turn, so an index says which rows are the answer: no Set of its ids per turn.
    const answerStart = turnItems.length - answer.length;
    const reply = midTaskReply(turnItems);
    let answerShown = false;
    const hasWork = process.some((item) => isProcess(item) && !lifted.has(item.id));

    let run: TimelineItem[] = [];
    const flush = (next?: TimelineItem) => {
      if (run.length === 0) return;
      if (quietBookkeeping && run.every((item) => item.kind === 'tool' && item.ok !== false && isBookkeeping(item.name))) {
        run = [];
        return;
      }
      // Counted in one pass rather than three filters: this runs for every turn on every appended item.
      let tools = 0;
      let thoughts = 0;
      let notes = 0;
      for (const item of run) {
        if (item.kind === 'tool') tools += 1;
        else if (item.kind === 'thinking') thoughts += 1;
        else if (item.kind === 'assistant') notes += 1;
      }
      entries.push({
        kind: 'process',
        id: run[0].id,
        items: run,
        tools,
        thoughts,
        notes,
        ms: runMs(run, next),
        live,
        active: live,
      });
      run = [];
    };
    const turnFirst = entries.length;
    // Next steps are offered after the answer, wherever in the turn the agent proposed them; a running turn has no
    // answer yet, so it shows them once it ends.
    const nextSteps: TimelineItem[] = [];
    turnItems.forEach((item, index) => {
      if (repeated.has(item.id)) return;
      if (item.kind === 'next') {
        nextSteps.push(item);
        return;
      }
      const inAnswer = index >= answerStart || lifted.has(item.id);
      // Only the answer's text is shown open: thinking and bookkeeping calls between its paragraphs still fold as work.
      if (isProcess(item) && !(inAnswer && item.kind === 'assistant')) {
        run.push(item);
        return;
      }
      flush(item);
      if (inAnswer && item.kind === 'assistant') {
        const text = latest.get(item.id);
        // A reply given on the way is not the turn's answer: the label waits for that one.
        const onTheWay = item.id === reply && index < answerStart;
        entries.push({ kind: 'item', item: text === undefined ? item : { ...item, text }, answer: { label: !answerShown && hasWork && !onTheWay } });
        if (!onTheWay) answerShown = true;
      } else entries.push({ kind: 'item', item });
    });
    flush();
    if (!live) for (const item of nextSteps) entries.push({ kind: 'item', item });
    // Only the work still going is live: a group that a question, an approval or a note ended is finished, so it says
    // "Worked for …" rather than spinning on under its answered question.
    if (live) {
      for (let index = turnFirst; index < entries.length - 1; index += 1) {
        const entry = entries[index];
        if (entry.kind === 'process') entries[index] = { ...entry, active: false };
      }
    }
  });
  return entries;
}

/**
 * Whether a group is folded. The reader's click always wins; without one the group follows `fallback`: folded once its
 * turn has finished, open while it runs.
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

/** "Worked for 2m 14s · 12 steps" once the turn is over, "Working · 12 steps" while it runs. */
export function processHeader(entry: Extract<TimelineEntry, { kind: 'process' }>): string {
  const steps = entry.tools === 0 ? '' : `${entry.tools} step${entry.tools === 1 ? '' : 's'}`;
  const time = entry.active ? '' : fmtDuration(entry.ms);
  const head = entry.active ? 'Working' : time ? `Worked for ${time}` : 'Worked';
  return [head, steps].filter(Boolean).join(' · ');
}

/** "3 tool calls · 2 thoughts · 1 note": what is inside a group. */
export function processSummary(entry: Extract<TimelineEntry, { kind: 'process' }>): string {
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const parts: string[] = [];
  if (entry.tools) parts.push(plural(entry.tools, 'tool call'));
  if (entry.thoughts) parts.push(plural(entry.thoughts, 'thought'));
  if (entry.notes) parts.push(plural(entry.notes, 'note'));
  return parts.join(' · ');
}
