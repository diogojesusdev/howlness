import { describe, expect, it } from 'vitest';
import { shouldNotify } from './notifyPolicy';

describe('shouldNotify', () => {
  const base = { focused: true, visible: true, activeSessionId: 's1', sessionId: 's1' };

  it('stays quiet for the session the user is watching', () => {
    expect(shouldNotify(base)).toBe(false);
  });

  it('notifies for another session', () => {
    expect(shouldNotify({ ...base, sessionId: 's2' })).toBe(true);
  });

  it('notifies when the window is not focused', () => {
    expect(shouldNotify({ ...base, focused: false })).toBe(true);
  });

  it('notifies when the window is hidden', () => {
    expect(shouldNotify({ ...base, visible: false })).toBe(true);
  });

  it('notifies when nothing is selected', () => {
    expect(shouldNotify({ ...base, activeSessionId: null })).toBe(true);
  });
});
