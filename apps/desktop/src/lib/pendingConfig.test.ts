import { describe, expect, it } from 'vitest';
import { isPendingConfig, pendingApplyAria, pendingApplyCount, pendingApplyTitle, pendingConfigLabel } from './pendingConfig';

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

describe('the apply pill', () => {
  it('counts the distinct settings that wait', () => {
    expect(pendingApplyCount(['mode', 'context'])).toBe(2);
    expect(pendingApplyCount(['effort'])).toBe(1);
    expect(pendingApplyCount(['mode', 'mode'])).toBe(1);
    expect(pendingApplyCount(undefined)).toBe(0);
    expect(pendingApplyCount([])).toBe(0);
  });

  it('names what it does from the count, so the meaning is not colour alone', () => {
    expect(pendingApplyAria(['effort'])).toBe('Apply 1 pending setting now');
    expect(pendingApplyAria(['mode', 'skills'])).toBe('Apply 2 pending settings now');
    expect(pendingApplyAria(undefined)).toBeNull();
  });

  it('names what waits, and what pressing it does', () => {
    expect(pendingApplyTitle(['effort']))
      .toBe('1 pending: effort — stops the running turn, applies it and continues where it stopped');
    expect(pendingApplyTitle(['mode', 'skills']))
      .toBe('2 pending: mode, skills — stops the running turn, applies them and continues where it stopped');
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

  it('marks a field by name, the deferred model included (effort only for records from an older build)', () => {
    expect(isPendingConfig(['effort'], 'effort')).toBe(true);
    expect(isPendingConfig(['model'], 'model')).toBe(true);
    expect(isPendingConfig(['effort'], 'model')).toBe(false);
  });
});
