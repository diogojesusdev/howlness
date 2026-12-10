import { describe, expect, it } from 'vitest';
import { modeGuidance, parseSessionMode } from '../src/session-mode.js';

describe('session modes', () => {
  it('accepts only the three known modes', () => {
    expect(parseSessionMode('autopilot')).toBe('autopilot');
    expect(parseSessionMode('normal')).toBe('normal');
    expect(parseSessionMode('grill')).toBe('grill');
    expect(parseSessionMode('grilla')).toBe('grill'); // legacy saved value
    expect(parseSessionMode('turbo')).toBeNull();
    expect(parseSessionMode(undefined)).toBeNull();
  });

  it('adds nothing in normal mode, so it behaves as before', () => {
    expect(modeGuidance('normal', undefined)).toBe('');
    expect(modeGuidance('normal', 'normal')).toBe('');
  });

  it('tells the agent when a session goes back to normal', () => {
    expect(modeGuidance('normal', 'grill')).toContain('NORMAL');
  });

  it('gives autopilot and grill opposite instructions about asking', () => {
    expect(modeGuidance('autopilot', undefined)).toContain('AUTOPILOT');
    expect(modeGuidance('autopilot', undefined)).toContain('truly cannot proceed');
    expect(modeGuidance('grill', 'normal')).toContain('GRILL');
    expect(modeGuidance('grill', 'normal')).toContain('call ask_user before going further');
  });
});
