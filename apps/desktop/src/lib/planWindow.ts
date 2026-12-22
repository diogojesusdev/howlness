export interface WindowedTodos<T> {
  items: T[];
  before: number;
  after: number;
}

/**
 * The steps an open plan shows before "Show all": `size` of them around the current one, one of them before it. Near
 * either end the window slides instead of shrinking, and a plan only one step longer than the window is shown whole,
 * so the button never hides just one step.
 */
export function planWindow<T extends { status: string }>(todos: T[], size = 5, before = 1): WindowedTodos<T> {
  if (todos.length <= size + 1) return { items: todos, before: 0, after: 0 };
  let current = todos.findIndex((todo) => todo.status === 'in_progress');
  if (current < 0) current = todos.findIndex((todo) => todo.status !== 'completed');
  if (current < 0) current = todos.length - 1;
  const start = Math.min(Math.max(0, current - before), todos.length - size);
  return { items: todos.slice(start, start + size), before: start, after: todos.length - start - size };
}
