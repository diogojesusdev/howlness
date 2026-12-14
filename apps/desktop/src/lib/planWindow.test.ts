import { describe, expect, it } from 'vitest';
import { planWindow } from './planWindow';

const steps = (...statuses: string[]) => statuses.map((status, id) => ({ id, status }));

describe('planWindow', () => {
  it('shows the step in progress, one before it and two after it', () => {
    const out = planWindow(steps('completed', 'completed', 'completed', 'in_progress', 'pending', 'pending', 'pending'));
    expect(out.items.map((todo) => todo.id)).toEqual([2, 3, 4, 5]);
    expect(out.before).toBe(2);
    expect(out.after).toBe(1);
  });

  it('falls back to the first open step, then to the last one', () => {
    expect(planWindow(steps('completed', 'pending', 'pending', 'pending', 'pending')).items.map((todo) => todo.id)).toEqual([0, 1, 2, 3]);
    expect(planWindow(steps('completed', 'completed', 'completed')).items.map((todo) => todo.id)).toEqual([1, 2]);
  });
});
