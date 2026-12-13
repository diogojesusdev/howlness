import { describe, expect, it } from 'vitest';
import { isPendingConfig, pendingApplyTitle, pendingConfigLabel } from './pendingConfig';

describe('the pending-config label', () => {
  it('counts the fields waiting for the next prompt, in the order they were picked', () => {
    expect(pendingConfigLabel(['preset', 'mode'])).toBe('2 pending: preset, mode');
    expect(pendingConfigLabel(['context'])).toBe('1 pending: context');
  });

  it('says nothing when nothing waits, and does not count a field twice', () => {
    expect(pendingConfigLabel(undefined)).toBeNull();
    expect(pendingConfigLabel([])).toBeNull();
    expect(pendingConfigLabel(['mode', 'mode'])).toBe('1 pending: mode');
  });
});

describe('the Apply now button', () => {
  it('names what waits, and what pressing it does', () => {
    expect(pendingApplyTitle(['effort']))
      .toBe('1 pending: effort — stops the running turn, applies it and continues where it stopped');
    expect(pendingApplyTitle(['mode', 'skills']))
      .toBe('2 pending: mode, skills — stops the running turn, applies them and continues where it stopped');
  });

  it('has no tooltip without a pending field, so the button is not drawn', () => {
    expect(pendingApplyTitle(undefined)).toBeNull();
    expect(pendingApplyTitle([])).toBeNull();
  });
});

describe('the mark on a picker', () => {
  it('marks exactly the fields that are waiting, whichever setting they are', () => {
    expect(isPendingConfig(['preset'], 'preset')).toBe(true);
    expect(isPendingConfig(['preset'], 'mode')).toBe(false);
    expect(isPendingConfig(undefined, 'context')).toBe(false);
  });

  it('marks effort and the deferred model like any other setting', () => {
    expect(isPendingConfig(['effort'], 'effort')).toBe(true);
    expect(isPendingConfig(['model'], 'model')).toBe(true);
    expect(isPendingConfig(['effort'], 'model')).toBe(false);
  });
});
