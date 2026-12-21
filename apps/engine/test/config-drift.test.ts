import type { ConfigChange } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { mergePending, sameSetting } from '../src/config-drift.js';

const change = (field: ConfigChange['field'], from: string | null, to: string): ConfigChange => ({ field, from, to, applied: false });

describe('pending settings follow the value, not the touch', () => {
  it('keeps one entry per field, from the value in force to the last pick', () => {
    const first = mergePending([], [change('mode', 'normal', 'autopilot')]);
    const second = mergePending(first, [change('mode', 'autopilot', 'plan')]);
    expect(second).toEqual([change('mode', 'normal', 'plan')]);
  });

  it.each([
    ['mode', 'normal', 'autopilot'],
    ['approvals', 'safe', 'ask'],
    ['context', 'model maximum', '200,000 tokens'],
    ['effort', 'high', 'low'],
    ['model', 'a/one', 'a/two'],
    ['preset', 'default', 'dev'],
  ] as const)('clears %s when it is set back to the value in force', (field, original, other) => {
    const drifted = mergePending([], [change(field, original, other)]);
    expect(drifted).toHaveLength(1);
    expect(mergePending(drifted, [change(field, other, original)])).toEqual([]);
  });

  it('clears skills set back to the same list, in any order, and to automatic', () => {
    const drifted = mergePending([], [change('skills', 'a, b', 'c')]);
    expect(mergePending(drifted, [change('skills', 'c', 'b, a')])).toEqual([]);
    const fromAuto = mergePending([], [change('skills', null, 'a')]);
    expect(mergePending(fromAuto, [change('skills', 'a', 'automatic')])).toEqual([]);
  });

  it('keeps other fields waiting when one reverts', () => {
    const both = mergePending(mergePending([], [change('mode', 'normal', 'autopilot')]), [change('approvals', 'safe', 'ask')]);
    expect(mergePending(both, [change('mode', 'autopilot', 'normal')])).toEqual([change('approvals', 'safe', 'ask')]);
  });

  it('compares skills as sets and everything else as text', () => {
    expect(sameSetting('skills', null, 'automatic')).toBe(true);
    expect(sameSetting('skills', 'a, b', 'b,a')).toBe(true);
    expect(sameSetting('skills', 'a', 'a, b')).toBe(false);
    expect(sameSetting('mode', 'normal', 'autopilot')).toBe(false);
  });
});
