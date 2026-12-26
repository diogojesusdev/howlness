import { describe, expect, it } from 'vitest';
import { askCardsAllowed, modeGuidance, parseSessionMode, unattendedSession } from '../src/session-mode.js';

describe('session modes', () => {
  it('offers the ask-card tools in normal mode only', () => {
    expect(askCardsAllowed('autopilot')).toBe(false);
    expect(askCardsAllowed('normal')).toBe(true);
    expect(askCardsAllowed('grill')).toBe(true); // legacy saved value
    expect(askCardsAllowed(undefined)).toBe(true);
    expect(askCardsAllowed('turbo')).toBe(true);
  });

  it('accepts only the two known modes, and reads a legacy saved grill as normal', () => {
    expect(parseSessionMode('autopilot')).toBe('autopilot');
    expect(parseSessionMode('normal')).toBe('normal');
    expect(parseSessionMode('grill')).toBe('normal'); // legacy saved value
    expect(parseSessionMode('grilla')).toBe('normal'); // legacy saved value
    expect(parseSessionMode('turbo')).toBeNull();
    expect(parseSessionMode(undefined)).toBeNull();
  });

  it('gives normal mode the adversarial block that asks whenever something is unclear', () => {
    const block = modeGuidance('normal', undefined);
    expect(block).toContain('NORMAL');
    expect(block).toContain('Be adversarial and careful');
    expect(block).toContain('call ask_user before going further');
    expect(block).toContain('one focused question at a time');
    expect(block.split(/\s+/).length).toBeLessThan(150);
    expect(modeGuidance('normal', 'normal')).toBe(block);
  });

  it('adds nothing in normal mode when the session cannot or must not ask', () => {
    expect(modeGuidance('normal', undefined, false)).toBe('');
    expect(modeGuidance('normal', 'normal', false)).toBe('');
  });

  it('tells the agent when a session goes back to normal', () => {
    expect(modeGuidance('normal', 'autopilot')).toContain('Earlier mode instructions no longer apply');
    expect(modeGuidance('normal', 'autopilot')).toContain('NORMAL');
    expect(modeGuidance('normal', 'autopilot', false)).toContain('NORMAL');
    expect(modeGuidance('normal', 'autopilot', false)).toContain('Earlier mode instructions no longer apply');
  });

  it('asks in the reply instead of with ask_user when the session has no ask_user tool', () => {
    const text = modeGuidance('autopilot', undefined, false);
    expect(text).toContain('AUTOPILOT');
    expect(text).not.toContain('ask_user');
    expect(text).toContain('Ask the user in your reply');
    expect(modeGuidance('autopilot', 'normal', false)).toBe(text);
    expect(modeGuidance('autopilot', undefined, true)).toBe(text);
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

  it('gives autopilot and normal opposite instructions about asking', () => {
    expect(modeGuidance('autopilot', undefined)).toContain('AUTOPILOT');
    expect(modeGuidance('autopilot', undefined)).toContain('truly cannot proceed');
    expect(modeGuidance('normal', 'autopilot')).toContain('NORMAL');
    expect(modeGuidance('normal', 'autopilot')).toContain('call ask_user before going further');
  });
});
