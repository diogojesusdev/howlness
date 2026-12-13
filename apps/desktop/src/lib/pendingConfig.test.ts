import { describe, expect, it } from 'vitest';
import { isPendingConfig, pendingConfigLabel } from './pendingConfig';

describe('the pending-config chip', () => {
  it('counts the fields waiting for the next prompt, in the order they were picked', () => {
    expect(pendingConfigLabel(['preset', 'mode'])).toBe('2 pending: preset, mode');
    expect(pendingConfigLabel(['context'])).toBe('1 pending: context');
  });

  it('says nothing when nothing waits, and does not count a field twice', () => {
    expect(pendingConfigLabel(undefined)).toBeNull();
    expect(pendingConfigLabel([])).toBeNull();
    expect(pendingConfigLabel(['mode', 'mode'])).toBe('1 pending: mode');
  });

  it('marks exactly the fields that are waiting', () => {
    expect(isPendingConfig(['preset'], 'preset')).toBe(true);
    expect(isPendingConfig(['preset'], 'mode')).toBe(false);
    expect(isPendingConfig(undefined, 'context')).toBe(false);
  });
});
