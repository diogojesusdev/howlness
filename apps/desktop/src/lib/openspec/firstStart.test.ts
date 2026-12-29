import { describe, expect, it } from 'vitest';
import { isFirstStart } from './firstStart';

const none = { open: 0, archived: 0 };
const idle = { state: 'idle' as const, lastTurnEndedAt: null, hasQuestions: false };

describe('isFirstStart', () => {
  it('is an OpenSpec workspace with no change and no session that ran', () => {
    expect(isFirstStart({ openspec: true, changes: none, sessions: [] })).toBe(true);
    expect(isFirstStart({ openspec: true, changes: none, sessions: [idle] })).toBe(true);
  });
  it('ends with the first turn, the first change or an archived one', () => {
    expect(isFirstStart({ openspec: true, changes: none, sessions: [{ ...idle, state: 'running' }] })).toBe(false);
    expect(isFirstStart({ openspec: true, changes: none, sessions: [{ ...idle, lastTurnEndedAt: '2026-12-29T10:00:00Z' }] })).toBe(false);
    expect(isFirstStart({ openspec: true, changes: { open: 1, archived: 0 }, sessions: [] })).toBe(false);
    expect(isFirstStart({ openspec: true, changes: { open: 0, archived: 2 }, sessions: [] })).toBe(false);
  });
  it('hides nothing before the changes are known, nor in other workspaces', () => {
    expect(isFirstStart({ openspec: true, changes: null, sessions: [] })).toBe(false);
    expect(isFirstStart({ openspec: false, changes: none, sessions: [] })).toBe(false);
  });
});
