import { describe, expect, it } from 'vitest';
import { showsContinue, showsResume } from './interruptedTurn';

const message = { kind: 'user' } as const;

describe('showsContinue', () => {
  it('is offered on the stop itself, and is gone once the user writes something else or it runs again', () => {
    expect(showsContinue({ state: 'interrupted', stoppedBy: 'user' }, { kind: 'cancelled' })).toBe(true);
    expect(showsContinue({ state: 'interrupted', stoppedBy: 'user' }, message)).toBe(false);
    expect(showsContinue({ state: 'running', stoppedBy: 'user' }, { kind: 'cancelled' })).toBe(false);
    expect(showsContinue({ state: 'interrupted', stoppedBy: 'apply-now' }, { kind: 'cancelled' })).toBe(false);
  });
});

describe('showsResume', () => {
  it('offers Resume for a turn the engine lost: interrupted with no stoppedBy and a prompt left to continue', () => {
    expect(showsResume({ state: 'interrupted' }, message)).toBe(true);
    expect(showsResume({ state: 'interrupted', stoppedBy: null }, message)).toBe(true);
    expect(showsResume({ state: 'interrupted' }, { kind: 'assistant' })).toBe(true);
  });

  it('never offers it for a stop the user asked for, with or without the cancelled message', () => {
    expect(showsResume({ state: 'interrupted', stoppedBy: 'user' }, { kind: 'cancelled' })).toBe(false);
    // The user deleted the cancelled message: the stop is still deliberate.
    expect(showsResume({ state: 'interrupted', stoppedBy: 'user' }, message)).toBe(false);
    expect(showsResume({ state: 'interrupted', stoppedBy: 'user' }, undefined)).toBe(false);
  });

  it('never offers it for Apply now, whose stop continues at once', () => {
    expect(showsResume({ state: 'interrupted', stoppedBy: 'apply-now' }, message)).toBe(false);
    expect(showsResume({ state: 'interrupted', stoppedBy: 'apply-now' }, { kind: 'cancelled' })).toBe(false);
  });

  it('leaves a cancelled or failed last item to its own row (an error keeps Retry)', () => {
    expect(showsResume({ state: 'interrupted' }, { kind: 'cancelled' })).toBe(false);
    expect(showsResume({ state: 'interrupted' }, { kind: 'error' })).toBe(false);
    expect(showsResume({ state: 'interrupted' }, undefined)).toBe(false);
  });

  it('is only for an interrupted session', () => {
    for (const state of ['running', 'idle', 'error'] as const) expect(showsResume({ state }, message)).toBe(false);
    expect(showsResume(null, message)).toBe(false);
  });
});
