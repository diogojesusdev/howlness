import { describe, expect, it } from 'vitest';
import { planStatus } from './planStatus';

const steps = (...statuses: string[]) => statuses.map((status) => ({ status }));

describe('planStatus', () => {
  it('says done only when every step the goal wrote is completed', () => {
    expect(planStatus('done', steps('completed', 'completed'))).toBe('done');
    expect(planStatus('done', steps('completed', 'in_progress'))).toBe('active');
    expect(planStatus('done', steps('completed', 'completed', 'pending'))).toBe('active');
  });

  it('keeps a done goal with no steps done', () => {
    expect(planStatus('done', [])).toBe('done');
  });

  it('keeps blocked and active as they are, and treats a missing status as active', () => {
    expect(planStatus('blocked', steps('in_progress'))).toBe('blocked');
    expect(planStatus('blocked', [])).toBe('blocked');
    expect(planStatus('active', steps('completed', 'completed'))).toBe('active');
    expect(planStatus(null, steps('completed'))).toBe('active');
    expect(planStatus(undefined, [])).toBe('active');
  });
});
