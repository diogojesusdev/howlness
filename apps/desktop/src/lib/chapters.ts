import type { TimelineItem } from '@howlness/protocol';
import { readNote, withoutDecisions, type AgentNote, type Decision } from './agentNotes';
import { isBookkeeping, runMs, type TimelineEntry } from './processGroups';
import { stepsSummary } from './stepText';
import { todoLines, type TodoLine } from './toolText';

/**
 * The session log as chapters (ADR-0067): the steps between two of the agent's notes are one chapter, titled with what
 * the note said it was about to do and closed with what the next note said it found. A chapter the agent did not
 * announce takes the plan step it was on, else a plain summary of its steps. Nothing is dropped: the reasoning, the
 * passing hooks and the answered approvals of a turn are inside its chapters.
 */
export interface Chapter {
  kind: 'chapter';
  id: string;
  title: string;
  /** The note its title came from, so a search hit in that note finds the title. */
  titleFrom?: string;
  found: string;
  foundFrom?: string;
  /** Everything in it, in order; notes that the title and finding already say in full are left out. */
  items: TimelineItem[];
  /** Every item it stands for, those notes included. */
  ids: string[];
  /** Its tool calls, without the bookkeeping ones unless there is nothing else. */
  steps: number;
  ms: number;
  active: boolean;
  /** The last thing it did failed, so its title must not look like a success. */
  failed: boolean;
  /** Only reasoning or hooks, no steps: one quiet line. */
  aside: boolean;
}

export type ThreadEntry =
  | Extract<TimelineEntry, { kind: 'item' }>
  | Chapter
  | { kind: 'decision'; id: string; noteId: string; decision: Decision };

type ProcessEntry = Extract<TimelineEntry, { kind: 'process' }>;
type ToolItem = Extract<TimelineItem, { kind: 'tool' }>;
type Note = Extract<TimelineItem, { kind: 'assistant' }>;

/** A tool call that is work, not a label or a plan tick. */
export const isStep = (item: TimelineItem): item is ToolItem => item.kind === 'tool' && !isBookkeeping(item.name);

const noteCache = new WeakMap<object, { text: string; note: AgentNote }>();
function noteOf(item: Note): AgentNote {
  const known = noteCache.get(item);
  if (known?.text === item.text) return known.note;
  const note = readNote(item.text);
  noteCache.set(item, { text: item.text, note });
  return note;
}

const planTool = (item: ToolItem): 'todo_write' | 'todo_tick' | null => /(todo_write|todo_tick)$/.exec(item.name)?.[1] as 'todo_write' | 'todo_tick' ?? null;

/** The plan after a call to a plan tool. */
function planAfter(todos: TodoLine[], item: ToolItem): TodoLine[] {
  const tool = planTool(item);
  if (tool === 'todo_write') return todoLines(item.args);
  if (tool !== 'todo_tick') return todos;
  const args = (item.args ?? {}) as { step?: unknown; content?: unknown; status?: unknown };
  const status = args.status === 'in_progress' || args.status === 'pending' ? args.status : 'completed';
  return todos.map((todo, index) => (args.step === index + 1 || (typeof args.content === 'string' && args.content.trim() === todo.content) ? { ...todo, status } : todo));
}
const planStep = (todos: TodoLine[]): string => todos.find((todo) => todo.status === 'in_progress')?.content ?? '';

/** What a run without steps holds, for its one quiet line. */
function asideTitle(items: readonly TimelineItem[]): string {
  const hooks = items.filter((item) => item.kind === 'hook').length;
  const parts = [items.some((item) => item.kind === 'thinking') ? 'Reasoning' : '', hooks ? `${hooks} hook${hooks === 1 ? '' : 's'} ran` : ''].filter(Boolean);
  return parts.join(' · ') || 'Permission';
}

const at = (entry: TimelineEntry | undefined): TimelineItem | undefined => (entry?.kind === 'item' ? entry.item : entry?.items[0]);

export function toChapters(entries: readonly TimelineEntry[], root = ''): ThreadEntry[] {
  const out: ThreadEntry[] = [];
  let todos: TodoLine[] = [];
  /** The newest finished chapter of the turn: the one the next note's finding is about. */
  let last: Chapter | null = null;
  let planned = new Set<string>();

  const split = (entry: ProcessEntry, next: TimelineItem | undefined) => {
    let items = entry.items;
    let tail: Note | null = null;
    if (entry.active) {
      // Text the running turn wrote after its last step may be its answer: it stays open until a step follows it.
      const index = items.findLastIndex((item) => item.kind === 'assistant' && !!item.text.trim());
      if (index >= 0 && !items.slice(index + 1).some(isStep)) {
        tail = items[index] as Note;
        items = items.filter((_, position) => position !== index);
      }
    }
    let current: Chapter | null = null;
    /** Reasoning and hooks before the chapter they lead to. */
    let loose: TimelineItem[] = [];

    const attach = (rows: TimelineItem[]) => {
      if (rows.length === 0) return;
      if (last) {
        last.items.push(...rows);
        last.ids.push(...rows.map((row) => row.id));
      } else if (!entry.active && rows.some((row) => row.kind !== 'tool')) {
        out.push(last = { kind: 'chapter', id: rows[0].id, title: asideTitle(rows), found: '', items: rows, ids: rows.map((row) => row.id), steps: 0, ms: 0, active: false, failed: false, aside: true });
      }
    };
    const close = (following: TimelineItem | undefined) => {
      const chapter = current;
      current = null;
      if (!chapter) return;
      const tools = chapter.items.filter((item): item is ToolItem => item.kind === 'tool');
      if (tools.length === 0 || (!chapter.titleFrom && !tools.some(isStep))) {
        // A note no step followed is simply something the agent said.
        attach(chapter.items.filter((item) => item.kind !== 'assistant'));
        for (const note of notes) {
          const said = withoutDecisions(note.text);
          if (said) out.push({ kind: 'item', item: said === note.text ? note : { ...note, text: said } });
        }
        return;
      }
      const steps = tools.filter(isStep);
      chapter.steps = steps.length || tools.length;
      chapter.ms = runMs(chapter.items, following);
      chapter.active = entry.live && tools.some((tool) => tool.ok === undefined && !tool.resultText);
      chapter.failed = steps[steps.length - 1]?.ok === false;
      out.push(chapter);
      last = chapter;
    };
    let notes: Note[] = [];
    const open = (id: string): Chapter => {
      const step = planStep(todos);
      const title = step && !planned.has(step) ? step : '';
      if (title) planned.add(title);
      notes = [];
      current = { kind: 'chapter', id, title, found: '', items: loose, ids: loose.map((row) => row.id), steps: 0, ms: 0, active: false, failed: false, aside: false };
      loose = [];
      return current;
    };
    const add = (chapter: Chapter, item: TimelineItem) => { chapter.items.push(item); chapter.ids.push(item.id); };
    const hasSteps = (chapter: Chapter | null): boolean => !!chapter?.items.some(isStep);

    items.forEach((item) => {
      if (item.kind === 'assistant') {
        if (!item.text.trim()) return;
        const note = noteOf(item);
        if (current && (hasSteps(current) || note.decisions.length)) close(item);
        let { title, found } = note;
        let placed = false;
        if (found && last && !last.aside && !last.found) {
          last.found = found;
          last.foundFrom = item.id;
          last.ids.push(item.id);
          if (!title && note.more) last.items.push(item);
          placed = true;
        } else if (!title) title = found;
        note.decisions.forEach((decision, index) => out.push({ kind: 'decision', id: `${item.id}:decision:${index}`, noteId: item.id, decision }));
        if (!title || (placed && title === found)) return;
        // Untouched by what a plan step may say: the agent's own words come first.
        const chapter: Chapter = current ?? open(item.id);
        // A second note before any step takes the title: the first one is kept inside.
        const earlier = notes[notes.length - 1];
        if (earlier && !chapter.items.includes(earlier)) chapter.items.push(earlier);
        chapter.title = title;
        chapter.titleFrom = item.id;
        chapter.ids.push(item.id);
        notes.push(item);
        if (note.more || (found && !placed && found !== title)) chapter.items.push(item);
        return;
      }
      if (item.kind === 'tool') {
        if (planTool(item)) {
          const before = planStep(todos);
          todos = planAfter(todos, item);
          const step = planStep(todos);
          if (step && step !== before && hasSteps(current)) close(item);
        }
        add(current ?? open(item.id), item);
        if (current && !(current as Chapter).title && planStep(todos) && !planned.has(planStep(todos))) {
          (current as Chapter).title = planStep(todos);
          planned.add(planStep(todos));
        }
        return;
      }
      if (current) add(current, item);
      else loose.push(item);
    });
    const before = out.length;
    close(tail ?? next);
    attach(loose);
    const newest = out.length > before ? last : null;
    if (newest && entry.active && !tail) newest.active = true;
    if (tail) out.push({ kind: 'item', item: tail, answer: { label: true } });
  };

  entries.forEach((entry, index) => {
    if (entry.kind === 'item') {
      if (entry.item.kind === 'user') { last = null; planned = new Set(); }
      out.push(entry);
      return;
    }
    split(entry, at(entries[index + 1]));
  });
  for (const entry of out) {
    if (entry.kind !== 'chapter') continue;
    if (!entry.title) entry.title = entry.active ? 'Working' : stepsSummary(entry.items, root);
    if (entry.active) entry.failed = false;
  }
  return out;
}

/** How many steps the running chapter shows while it is closed. */
export const LATEST_STEPS = 3;

/** The rows a chapter draws: all of them when open, the newest steps while it runs closed, none otherwise. */
export function chapterRows(chapter: Chapter, open: boolean): TimelineItem[] {
  if (open) return chapter.items;
  return chapter.active ? chapter.items.filter(isStep).slice(-LATEST_STEPS) : [];
}
