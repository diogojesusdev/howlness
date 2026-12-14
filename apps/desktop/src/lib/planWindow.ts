export interface WindowedTodos<T> {
  items: T[];
  before: number;
  after: number;
}

/** The step in progress (else the first one not done, else the last), one step before it and two after it. */
export function planWindow<T extends { status: string }>(todos: T[], before = 1, after = 2): WindowedTodos<T> {
  if (todos.length === 0) return { items: [], before: 0, after: 0 };
  let current = todos.findIndex((todo) => todo.status === 'in_progress');
  if (current < 0) current = todos.findIndex((todo) => todo.status !== 'completed');
  if (current < 0) current = todos.length - 1;
  const start = Math.max(0, current - before);
  const end = Math.min(todos.length, current + after + 1);
  return { items: todos.slice(start, end), before: start, after: todos.length - end };
}
