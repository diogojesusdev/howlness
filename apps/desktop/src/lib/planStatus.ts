import type { GoalStatus } from '@howlness/protocol';

/**
 * What the plan bar's status chip says: the goal's own status, except that a goal marked done while any step is still
 * open reads as active — the agent has not finished the steps it set itself, so the chip must not claim done next to a
 * `5/6` meter. A done goal with no steps stays done, and blocked stays blocked.
 */
export function planStatus(goalStatus: GoalStatus | null | undefined, todos: ReadonlyArray<{ status: string }>): GoalStatus {
  const status = goalStatus ?? 'active';
  if (status !== 'done') return status;
  return todos.some((todo) => todo.status !== 'completed') ? 'active' : 'done';
}
