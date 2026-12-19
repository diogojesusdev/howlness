import { describe, expect, it } from 'vitest';
import { modeGuidance, parseSessionMode, unattendedSession } from '../src/session-mode.js';

describe('session modes', () => {
  it('accepts only the three known modes', () => {
    expect(parseSessionMode('autopilot')).toBe('autopilot');
    expect(parseSessionMode('normal')).toBe('normal');
    expect(parseSessionMode('grill')).toBe('grill');
    expect(parseSessionMode('grilla')).toBe('grill'); // legacy saved value
    expect(parseSessionMode('turbo')).toBeNull();
    expect(parseSessionMode(undefined)).toBeNull();
  });

  it('gives normal mode its own block, which asks only when a choice really matters', () => {
    const block = modeGuidance('normal', undefined);
    expect(block).toContain('NORMAL');
    expect(block).toContain('ask_user');
    expect(block).toContain('Never ask what you can look up');
    expect(block.split(/\s+/).length).toBeLessThan(150);
    expect(modeGuidance('normal', 'normal')).toBe(block);
  });

  it('adds nothing in normal mode when the session cannot or must not ask', () => {
    expect(modeGuidance('normal', undefined, false)).toBe('');
    expect(modeGuidance('normal', 'normal', false)).toBe('');
  });

  it('tells the agent when a session goes back to normal', () => {
    expect(modeGuidance('normal', 'grill')).toContain('Earlier mode instructions no longer apply');
    expect(modeGuidance('normal', 'grill')).toContain('NORMAL');
    expect(modeGuidance('normal', 'grill', false)).toContain('NORMAL');
    expect(modeGuidance('normal', 'autopilot', false)).toContain('Earlier mode instructions no longer apply');
  });

  it('leaves autopilot and grill as they were whether or not the session asks', () => {
    expect(modeGuidance('autopilot', undefined, false)).toBe(modeGuidance('autopilot', undefined));
    expect(modeGuidance('grill', 'normal', false)).toBe(modeGuidance('grill', 'normal'));
  });

  it('treats leads, hook runs, reviews, runbooks, sub-agents and OpenSpec stage runs as unattended', () => {
    expect(unattendedSession({ kind: 'work' })).toBe(false);
    expect(unattendedSession({ kind: 'work', parentId: null, hookRun: null, openspec: null })).toBe(false);
    expect(unattendedSession({ kind: 'workspace-master' })).toBe(true);
    expect(unattendedSession({ kind: 'review' })).toBe(true);
    expect(unattendedSession({ kind: 'temporary' })).toBe(true);
    expect(unattendedSession({ kind: 'work', parentId: 'abc' })).toBe(true);
    expect(unattendedSession({ kind: 'work', hookRun: { hookId: 'h' } })).toBe(true);
    expect(unattendedSession({ kind: 'work', openspec: { stage: 'apply' } })).toBe(true);
  });

  it('gives autopilot and grill opposite instructions about asking', () => {
    expect(modeGuidance('autopilot', undefined)).toContain('AUTOPILOT');
    expect(modeGuidance('autopilot', undefined)).toContain('truly cannot proceed');
    expect(modeGuidance('grill', 'normal')).toContain('GRILL');
    expect(modeGuidance('grill', 'normal')).toContain('call ask_user before going further');
  });
});
