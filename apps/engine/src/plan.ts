import type { GoalStatus, SessionGoal, SessionPlan, TodoItem, TodoStatus } from '@howlness/protocol';
import { shortId } from './paths.js';
import { nowIso } from './store.js';

/**
 * The visible plan of a session: the goal it is working towards and the ordered
 * steps. The agent owns it through the `set_goal`, `todo_write` and `todo_tick`
 * tools, so the rules here are the ones the model cannot get wrong: lengths are
 * clipped, a second in-progress item degrades to pending, and an empty objective
 * clears.
 */
export const MAX_TODOS = 20;
const MAX_OBJECTIVE = 500;
const MAX_DONE_WHEN = 300;
const MAX_NOTE = 300;
const MAX_TODO_TEXT = 200;
/** The working notes a fresh context starts from: enough for decisions and dead ends, too short for a report. */
export const MAX_NOTES = 2000;

/** The tools that write the visible plan: the only calls that make the plan current again. */
export const PLAN_TOOLS = new Set(['set_goal', 'todo_write', 'todo_tick']);

const GOAL_STATUSES: GoalStatus[] = ['active', 'done', 'blocked'];
const TODO_STATUSES: TodoStatus[] = ['pending', 'in_progress', 'completed'];

export const emptyPlan = (): SessionPlan => ({ goal: null, todos: [] });

const clip = (value: unknown, max: number): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const asGoalStatus = (value: unknown): GoalStatus | null => (GOAL_STATUSES.includes(value as GoalStatus) ? (value as GoalStatus) : null);
const asTodoStatus = (value: unknown): TodoStatus | null => (TODO_STATUSES.includes(value as TodoStatus) ? (value as TodoStatus) : null);

function sanitizeGoal(raw: unknown): SessionGoal | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<SessionGoal>;
  const objective = clip(value.objective, MAX_OBJECTIVE);
  if (!objective) return null;
  const createdAt = typeof value.createdAt === 'string' ? value.createdAt : nowIso();
  return {
    objective,
    doneWhen: clip(value.doneWhen, MAX_DONE_WHEN) || null,
    status: asGoalStatus(value.status) ?? 'active',
    note: clip(value.note, MAX_NOTE) || null,
    createdAt,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : createdAt,
  };
}

function sanitizeTodos(raw: unknown): TodoItem[] {
  if (!Array.isArray(raw)) return [];
  let inProgress = false;
  const todos: TodoItem[] = [];
  for (const entry of raw) {
    if (todos.length >= MAX_TODOS) break;
    if (!entry || typeof entry !== 'object') continue;
    const value = entry as Partial<TodoItem>;
    const content = clip(value.content, MAX_TODO_TEXT);
    if (!content) continue;
    let status = asTodoStatus(value.status) ?? 'pending';
    if (status === 'in_progress') {
      if (inProgress) status = 'pending';
      else inProgress = true;
    }
    todos.push({ id: typeof value.id === 'string' && value.id ? value.id : shortId('td'), content, status });
  }
  return todos;
}

/** A plan read back from the session meta file, or a fresh one. */
export function sanitizePlan(raw: unknown): SessionPlan {
  if (!raw || typeof raw !== 'object') return emptyPlan();
  const value = raw as Partial<SessionPlan>;
  return withNotes({ goal: sanitizeGoal(value.goal), todos: sanitizeTodos(value.todos) }, value.notes);
}

/** The plan with its working notes replaced; left as they were when none are given, cleared by an empty text. */
export function withNotes(plan: SessionPlan, notes: unknown): SessionPlan {
  if (typeof notes !== 'string') return plan;
  const { notes: _old, ...rest } = plan;
  const text = notes.trim().slice(0, MAX_NOTES);
  return text ? { ...rest, notes: text } : rest;
}

/** The agent's own notes, apart from the plan: repeating them in every plan answer would only cost tokens. */
export const workingNotes = (plan: SessionPlan): string => (plan.notes ? `Working notes you kept:\n${plan.notes}` : '');

/**
 * Whether two plans say the same thing to the user. The goal's timestamps do not count: redefining a goal with the
 * same words is not a change worth an event or a disk write. Compared field by field, in order, so a repeated tick of a
 * step that is already in that state or a todo list rewritten unchanged costs nothing.
 */
export function samePlan(a: SessionPlan, b: SessionPlan): boolean {
  const goal = (value: SessionGoal | null) => (value
    ? [value.objective, value.doneWhen ?? '', value.status, value.note ?? ''].join('\u0000')
    : '');
  if (goal(a.goal) !== goal(b.goal) || (a.notes ?? '') !== (b.notes ?? '')) return false;
  if (a.todos.length !== b.todos.length) return false;
  return a.todos.every((item, index) => {
    const other = b.todos[index]!;
    return item.id === other.id && item.content === other.content && item.status === other.status;
  });
}

/**
 * Creates or redefines the goal. An empty objective clears it. Redefining keeps
 * `createdAt` (it is the same goal evolving) and bumps `updatedAt`; omitted
 * fields keep their previous value so the agent can change one thing at a time.
 */
export function setGoal(
  previous: SessionGoal | null,
  input: { objective?: unknown; doneWhen?: unknown; status?: unknown; note?: unknown },
): SessionGoal | null {
  const objective = clip(input.objective, MAX_OBJECTIVE);
  if (!objective) return null;
  const now = nowIso();
  return {
    objective,
    doneWhen: input.doneWhen === undefined ? previous?.doneWhen ?? null : clip(input.doneWhen, MAX_DONE_WHEN) || null,
    status: asGoalStatus(input.status) ?? previous?.status ?? 'active',
    note: input.note === undefined ? previous?.note ?? null : clip(input.note, MAX_NOTE) || null,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

/**
 * Replaces the todo list. Ids follow the text so a rewrite keeps the rows the
 * user is already looking at stable, and only the first in-progress item stays
 * in progress (the list is the plan, not a wish list).
 */
export function setTodos(previous: TodoItem[], input: unknown): TodoItem[] {
  if (!Array.isArray(input)) return previous;
  const byText = new Map(previous.map((item) => [item.content, item.id]));
  let inProgress = false;
  const todos: TodoItem[] = [];
  for (const entry of input) {
    if (todos.length >= MAX_TODOS) break;
    if (!entry || typeof entry !== 'object') continue;
    const content = clip((entry as { content?: unknown }).content, MAX_TODO_TEXT);
    if (!content) continue;
    let status = asTodoStatus((entry as { status?: unknown }).status) ?? 'pending';
    if (status === 'in_progress') {
      if (inProgress) status = 'pending';
      else inProgress = true;
    }
    todos.push({ id: byText.get(content) ?? shortId('td'), content, status });
  }
  return todos;
}

/**
 * What the agent is told after it changes the goal while the todo list still stands: the list is drawn in the
 * session header, so a list written for the old goal is shown as this one's plan until the agent rewrites it.
 * Nothing when the goal is cleared, when it did not change, or when no step is left open.
 */
export function staleTodoNote(previous: SessionGoal | null, goal: SessionGoal | null, todos: TodoItem[]): string {
  if (!goal) return '';
  const open = todos.filter((item) => item.status !== 'completed').length;
  if (open === 0) return '';
  if (previous && previous.objective === goal.objective) {
    return goal.status === 'active'
      ? ''
      : `The goal is now ${goal.status}, but ${open} todo step${open === 1 ? ' is' : 's are'} still open: call todo_write to complete or drop ${open === 1 ? 'it' : 'them'}.`;
  }
  return `The goal changed while ${open} todo step${open === 1 ? ' is' : 's are'} still open, and the todo list is shown in the session header as this goal's plan: call todo_write now to rewrite it for the new goal.`;
}

/**
 * Catches a goal that changed under a todo list nobody rewrote. The set_goal result already tells the agent to call
 * todo_write, but a model can read that and move on, and the header then shows the old steps as the new goal's plan
 * until someone notices. This remembers which plan call came last, so the host can say it once when the turn ends.
 */
export class PlanWatch {
  #seq = 0;
  #goalAt = 0;
  #todosAt = 0;
  #nudgedAt = 0;

  /** A goal call: only a different objective than before counts as a change (a first goal, a status or a note do not). */
  goalSet(previous: SessionGoal | null, goal: SessionGoal | null): void {
    if (previous && goal && previous.objective !== goal.objective) this.#goalAt = ++this.#seq;
    if (!goal) this.#goalAt = 0;
  }

  todosWritten(): void {
    this.#todosAt = ++this.#seq;
  }

  /** What to tell the agent after a turn that changed the goal and left the old steps open; once per change. */
  nudge(plan: SessionPlan): string | null {
    if (!plan.goal || this.#goalAt === 0 || this.#goalAt <= this.#todosAt || this.#goalAt === this.#nudgedAt) return null;
    const open = plan.todos.filter((item) => item.status !== 'completed').length;
    if (open === 0) return null;
    this.#nudgedAt = this.#goalAt;
    return `The goal changed this turn, but the todo list shown in the session header still has ${open} open step${open === 1 ? '' : 's'} from the old goal. `
      + 'Call todo_write now to rewrite the list for the new goal (finished steps marked completed). Do nothing else this turn and answer in one short line.';
  }
}

/**
 * Tool calls a turn may run after the last plan write before it hears about the header mid-turn. Four is the work of
 * one step (a read, an edit, a search, a command) and few enough that a session which ticks per step never sees it.
 */
export const PLAN_REMINDER_TOOL_CALLS = 4;

export const SHORT_TITLE_MAX = 40;

/**
 * Tool calls in one turn that mean the turn did work a plan should describe. Three, not one: a question answered with a
 * read or a grep and nothing else is not a plan-worthy turn, and a nudge after those would be noise.
 */
export const PLAN_STALE_TOOL_CALLS = 3;

/** What a turn did besides the plan tools, for the stale-plan note. */
export interface PlanWork {
  /** Total tool calls the turn made, the delegation calls among them. */
  toolCalls: number;
  /** Sessions this turn started (`start_session`). */
  started: number;
  /** Messages it sent to other sessions (`message_session` and the Change Master / Workspace Master hand-offs). */
  messaged: number;
  /**
   * Tool calls since the last plan write: 0 means the plan was the last thing the turn did. What `planned` used to say
   * about the whole turn, it now says about the plan being current — a list written early does not stay fresh.
   */
  sincePlan?: number;
  /** Whether the turn wrote its plan at all: the turn called set_goal, todo_write or todo_tick. */
  planned?: boolean;
}

/** Whether the plan the session shows the user is out of date: there is none, or its goal is marked finished. */
export function planNotCurrent(plan: SessionPlan): boolean {
  return !plan.goal || plan.goal.status === 'done' || plan.goal.status === 'blocked';
}

/**
 * What the agent is told at the start of a request from the user when the plan the header draws is the previous
 * request's: finished (goal done or blocked) or a list with no goal. The end-of-turn nudge comes too late for that — it
 * is skipped once the turn wrote any plan, and a Workspace Master that explored for several calls before rewriting it left
 * a finished plan on screen as if it were current. A session that never wrote a plan gets a one-line hint, so the first
 * multi-step request starts with a list.
 */
export function planBeforeRequestNote(plan: SessionPlan): string | null {
  if (!plan.goal && plan.todos.length === 0) return 'No goal or todos yet — if this takes multiple steps, call set_goal with todos before starting.';
  if (!planNotCurrent(plan)) return null;
  const shown = plan.goal ? `the goal "${plan.goal.objective}" (marked ${plan.goal.status})` : 'a todo list with no goal';
  return `The plan shown in the session header is from the previous request: ${shown}. `
    + 'If this request is work to do, call set_goal and then todo_write for it before you start, so the header is true from the first step. '
    + 'If it is only a question, answer it in one line and leave the plan alone.';
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

function didWhat(work: PlanWork): string {
  const parts: string[] = [];
  if (work.started) parts.push(`started ${count(work.started, 'session')}`);
  if (work.messaged) parts.push(`messaged ${count(work.messaged, 'other session')}`);
  if (work.toolCalls) parts.push(`ran ${count(work.toolCalls, 'tool')}`);
  return parts.join(', ');
}

/**
 * What a persistent session is told after a turn that did work and never touched a todo list that still has open steps.
 * Never a nudge to invent a list after the work is over: nobody gains from a retroactive plan, and it costs a model call.
 */
export function stalePlanNudge(plan: SessionPlan, work: PlanWork): string | null {
  if (work.planned) return null;
  const open = plan.todos.filter((item) => item.status !== 'completed').length;
  if (open > 0 && (work.toolCalls > 0 || work.started > 0 || work.messaged > 0)) {
    const since = work.sincePlan ?? work.toolCalls;
    const did = didWhat({ ...work, toolCalls: since }) || `ran ${count(since, 'tool')}`;
    return `The todo list shown in the session header has not been touched since it was written: you ${did} since then and ${open === 1 ? 'one step is' : `${open} steps are`} still open, which is what the user reads. `
      + 'Re-evaluate it now: call todo_write with every step at its true status (completed for what is finished, the next one in progress, drop or reword what no longer applies), even if nothing changed. Answer in one short line.';
  }
  return null;
}

const FILLER = /^(?:please|kindly|let'?s|we need to|i want to|i need to|make sure(?: that)?|ensure(?: that)?|the|a|an)\s+/i;

/**
 * A session name from a goal: the goal itself when it is short, otherwise the same words without the filler a
 * title does not need, cut at a word boundary so it reads whole.
 */
export function shortTitle(text: string, max = SHORT_TITLE_MAX): string {
  let value = clip(text, 500).replace(/[.:;,\s]+$/, '');
  if (value.length <= max) return value;
  for (let previous = ''; previous !== value;) {
    previous = value;
    value = value.replace(FILLER, '');
  }
  value = value.charAt(0).toUpperCase() + value.slice(1);
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:\-–—(]+$/, '')}…`;
}

/** The step the agent should act on next: the one already in progress, else the first one still open. */
export function nextOpenStep(plan: SessionPlan): TodoItem | null {
  const open = plan.todos.filter((item) => item.status !== 'completed');
  return open.find((item) => item.status === 'in_progress') ?? open[0] ?? null;
}

/**
 * One short line for the agent while it works, appended to a tool result (no turn of its own): what the header draws,
 * and the step to do next; with no list, a prompt to write one. Nothing when every step is completed.
 */
export function planReminder(plan: SessionPlan): string | null {
  if (plan.todos.length === 0) return '[Plan: none yet — call set_goal with todos (or todo_write) if this is multi-step]';
  const next = nextOpenStep(plan);
  if (!next) return null;
  const open = plan.todos.filter((item) => item.status !== 'completed').length;
  return `[Plan: ${open} open, next "${next.content}" — todo_tick what you finished]`;
}

/**
 * What a plan tool answers with: the plan as it now stands, then the step to do next (numbered as `describePlan` draws
 * it), so the model's next action follows from the result it just read instead of from its memory of the list.
 */
export function planResult(plan: SessionPlan): string {
  const described = describePlan(plan);
  if (!plan.todos.length) return described;
  const next = nextOpenStep(plan);
  if (!next) return `${described}\nNext: nothing — every step is completed. Use todo_write when the work moves on.`;
  return `${described}\nNext: ${plan.todos.indexOf(next) + 1}. ${next.content}`;
}

/**
 * Marks one step of the list without rewriting it: the cheap tick a model actually makes between tool calls. The step
 * is named by its 1-based position (as `describePlan` numbers it) or by its exact content; an unknown one is an error
 * that names the list. Only one step is in progress: the one just ticked takes the marker from whichever had it, and
 * `setTodos` still has the last word. A completed tick promotes the next pending step (see `advance`).
 */
export function tickTodo(
  previous: TodoItem[],
  input: { step?: unknown; content?: unknown; status?: unknown; advance?: unknown },
): { todos: TodoItem[] } | { error: string } {
  const status = asTodoStatus(input.status);
  const hasContent = typeof input.content === 'string' && clip(input.content, MAX_TODO_TEXT) !== '';
  if (!status || (!hasContent && input.step === undefined)) {
    return { error: 'A tick needs the step (its 1-based position) or its exact content, and status completed, in_progress or pending.' };
  }
  const listed = previous.length
    ? `the list has ${previous.length} step${previous.length === 1 ? '' : 's'}: ${previous.map((item, index) => `${index + 1}. ${item.content}`).join('; ')}`
    : 'there is no todo list yet: call todo_write first';
  if (!previous.length) return { error: `Nothing to tick, ${listed}.` };
  let index = -1;
  if (input.step !== undefined) {
    const position = typeof input.step === 'number' ? input.step : Number(String(input.step).trim());
    if (!Number.isInteger(position)) return { error: `The step must be a 1-based position, and ${listed}.` };
    index = position - 1;
    if (index < 0 || index >= previous.length) return { error: `Step ${position} is not in the list, and ${listed}.` };
  } else {
    const wanted = clip(input.content, MAX_TODO_TEXT);
    index = previous.findIndex((item) => item.content === wanted);
    if (index === -1) return { error: `No step says "${wanted}", and ${listed}.` };
  }
  const next = previous.map((item, at) => ({
    content: item.content,
    status: at === index ? status : status === 'in_progress' && item.status === 'in_progress' ? 'pending' : item.status,
  }));
  // Completing a step moves the marker on by itself unless the caller said not to or another step already holds it.
  if (status === 'completed' && input.advance !== false && !next.some((item) => item.status === 'in_progress')) {
    const after = next.findIndex((item, at) => at > index && item.status === 'pending');
    const promote = after !== -1 ? after : next.findIndex((item) => item.status === 'pending');
    if (promote !== -1) next[promote] = { ...next[promote]!, status: 'in_progress' };
  }
  return { todos: setTodos(previous, next) };
}

export function planProgress(plan: SessionPlan): { done: number; total: number } {
  const total = plan.todos.length;
  const done = plan.todos.filter((item) => item.status === 'completed').length;
  return { done, total };
}

/** What the agent sees back from the plan tools: the plan, not a promise. */
export function describePlan(plan: SessionPlan): string {
  const lines: string[] = [];
  if (plan.goal) {
    const goal = plan.goal;
    lines.push(`Goal (${goal.status}): ${goal.objective}`);
    if (goal.doneWhen) lines.push(`Done when: ${goal.doneWhen}`);
    if (goal.note) lines.push(`Note: ${goal.note}`);
  } else {
    lines.push('No goal is set.');
  }
  const { done, total } = planProgress(plan);
  if (total === 0) {
    lines.push('No todo list.');
  } else {
    lines.push(`Todos (${done}/${total} done):`);
    for (const item of plan.todos) {
      const mark = item.status === 'completed' ? '[x]' : item.status === 'in_progress' ? '[>]' : '[ ]';
      lines.push(`- ${mark} ${item.content}`);
    }
  }
  return lines.join('\n');
}
