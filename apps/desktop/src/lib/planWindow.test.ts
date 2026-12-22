import { describe, expect, it } from 'vitest';
import { planWindow } from './planWindow';

const steps = (...statuses: string[]) => statuses.map((status, id) => ({ id, status }));
const many = (done: number, total: number, running = true) =>
  steps(...Array.from({ length: total }, (_, i) => (i < done ? 'completed' : i === done && running ? 'in_progress' : 'pending')));
const ids = (todos: ReturnType<typeof steps>) => planWindow(todos).items.map((todo) => todo.id);

describe('planWindow', () => {
  it('shows one step before the one in progress and three after it', () => {
    const out = planWindow(many(5, 12));
    expect(out.items.map((todo) => todo.id)).toEqual([4, 5, 6, 7, 8]);
    expect(out.before).toBe(4);
    expect(out.after).toBe(3);
  });

  it('keeps five steps at both ends of the plan', () => {
    expect(ids(many(0, 12))).toEqual([0, 1, 2, 3, 4]);
    expect(ids(many(11, 12))).toEqual([7, 8, 9, 10, 11]);
    expect(ids(many(12, 12))).toEqual([7, 8, 9, 10, 11]);
  });

  it('falls back to the first open step when none is running', () => {
    expect(ids(many(5, 12, false))).toEqual([4, 5, 6, 7, 8]);
  });

  it('shows a plan of up to six steps whole', () => {
    expect(planWindow(steps())).toEqual({ items: [], before: 0, after: 0 });
    expect(ids(many(3, 6))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(ids(many(3, 7))).toHaveLength(5);
  });
});
