import type { TimelineItem } from '@howlness/protocol';
import { todoLines, type TodoLine } from './toolText';

type ToolItem = Extract<TimelineItem, { kind: 'tool' }>;
type GoalStatus = 'active' | 'done' | 'blocked';

/**
 * The visible plan as the page can follow it from the agent's own plan calls. It mirrors `setGoal`, `setTodos` and
 * `tickTodo` of the engine (apps/engine/src/plan.ts), so a step the header shows as in progress is the step this says.
 */
export interface PlanState {
  todos: TodoLine[];
  /** The goal's status as the engine keeps it; null when there is none (never set, or cleared). */
  goal: GoalStatus | null;
  /** The goal was marked done or cleared and no step was written since: what is left on the list is not being worked on. */
  ended: boolean;
}

export const emptyPlanState = (): PlanState => ({ todos: [], goal: null, ended: false });

type PlanTool = 'todo_write' | 'todo_tick' | 'set_goal';

export const planToolOf = (item: ToolItem): PlanTool | null => /(?:^|[^a-z0-9])(todo_write|todo_tick|set_goal)$/i.exec(item.name)?.[1]?.toLowerCase() as PlanTool ?? null;

/** Only the first step in progress stays so, as `setTodos` does. */
function oneInProgress(lines: TodoLine[]): TodoLine[] {
  let seen = false;
  return lines.map((line) => {
    if (line.status !== 'in_progress') return line;
    if (!seen) { seen = true; return line; }
    return { ...line, status: 'pending' };
  });
}

function tick(todos: TodoLine[], args: { step?: unknown; content?: unknown; status?: unknown; advance?: unknown }): TodoLine[] {
  const status = args.status;
  if (status !== 'pending' && status !== 'in_progress' && status !== 'completed') return todos;
  let index = -1;
  if (args.step !== undefined) {
    const position = typeof args.step === 'number' ? args.step : Number(String(args.step).trim());
    if (!Number.isInteger(position)) return todos;
    index = position - 1;
  } else if (typeof args.content === 'string' && args.content.trim()) {
    const wanted = args.content.replace(/\s+/g, ' ').trim();
    index = todos.findIndex((todo) => todo.content === wanted);
  }
  if (index < 0 || index >= todos.length) return todos;
  const next = todos.map((todo, at): TodoLine => ({
    content: todo.content,
    status: at === index ? status : status === 'in_progress' && todo.status === 'in_progress' ? 'pending' : todo.status,
  }));
  // Completing a step moves the marker on by itself, unless the caller said not to or another step already holds it.
  if (status === 'completed' && args.advance !== false && !next.some((todo) => todo.status === 'in_progress')) {
    const after = next.findIndex((todo, at) => at > index && todo.status === 'pending');
    const promote = after !== -1 ? after : next.findIndex((todo) => todo.status === 'pending');
    if (promote !== -1) next[promote] = { ...next[promote]!, status: 'in_progress' };
  }
  return next;
}

/** The plan after one call. A call that failed, or that the engine would refuse, changes nothing. */
export function planAfter(state: PlanState, item: ToolItem): PlanState {
  const tool = planToolOf(item);
  if (!tool || item.ok === false) return state;
  const args = (item.args ?? {}) as Record<string, unknown>;
  if (tool === 'todo_write') {
    if (!Array.isArray(args.todos)) return state;
    return { ...state, todos: oneInProgress(todoLines(args)), ended: false };
  }
  if (tool === 'todo_tick') {
    const todos = tick(state.todos, args);
    return todos === state.todos ? state : { ...state, todos, ended: false };
  }
  const objective = typeof args.objective === 'string' ? args.objective.replace(/\s+/g, ' ').trim() : '';
  // An empty objective clears the goal and leaves the list as it is; the steps are only written with a goal.
  if (!objective) return { ...state, goal: null, ended: true };
  const status = args.status === 'done' || args.status === 'blocked' || args.status === 'active' ? args.status : state.goal ?? 'active';
  const todos = Array.isArray(args.todos) && args.todos.length ? oneInProgress(todoLines(args)) : state.todos;
  return { todos, goal: status, ended: status === 'done' };
}

/** The step the agent is on: the one in progress, unless the goal it served is over. */
export const planStep = (state: PlanState): string => (state.ended ? '' : state.todos.find((todo) => todo.status === 'in_progress')?.content ?? '');

/**
 * The plan as it stood before each message of the user, from the whole timeline. The thread hides turns (notification
 * reports, howlness's own plan checks), and with them the calls that ticked steps off or closed the goal; reading the
 * plan from what is left would leave an old step in progress for every later question.
 */
export function planBeforeUsers(timeline: readonly TimelineItem[]): Map<string, PlanState> {
  const before = new Map<string, PlanState>();
  let state = emptyPlanState();
  for (const item of timeline) {
    if (item.kind === 'user') before.set(item.id, state);
    else if (item.kind === 'tool') state = planAfter(state, item);
  }
  return before;
}
