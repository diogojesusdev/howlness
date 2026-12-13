import { describe, expect, it } from 'vitest';
import { showsPlanStale } from './planStale';

const session = (overrides: Record<string, unknown> = {}) => ({
  planStale: true,
  kind: 'work' as const,
  archivedAt: null,
  goalStatus: 'done' as const,
  todosTotal: 3,
  ...overrides,
});

describe('the stale-plan mark', () => {
  it('shows on an idle session whose plan the engine no longer trusts', () => {
    expect(showsPlanStale(session())).toBe(true);
    expect(showsPlanStale(session({ goalStatus: 'blocked', todosTotal: 0 }))).toBe(true);
  });

  it('shows nothing for a plan that is current, or for a session the engine did not flag', () => {
    // A session that simply finished its plan: the engine clears the flag, so no mark.
    expect(showsPlanStale(session({ planStale: false }))).toBe(false);
    expect(showsPlanStale(session({ planStale: undefined }))).toBe(false);
    expect(showsPlanStale(null)).toBe(false);
    expect(showsPlanStale(undefined)).toBe(false);
  });

  it('has no plan to point at when the session never wrote one', () => {
    expect(showsPlanStale(session({ goalStatus: null, todosTotal: 0 }))).toBe(false);
    // Steps without a goal are still a plan on screen.
    expect(showsPlanStale(session({ goalStatus: null, todosTotal: 2 }))).toBe(true);
  });

  it('stays off a temporary run session and an archived one', () => {
    expect(showsPlanStale(session({ kind: 'temporary' }))).toBe(false);
    expect(showsPlanStale(session({ archivedAt: '2026-12-01T00:00:00.000Z' }))).toBe(false);
  });
});
