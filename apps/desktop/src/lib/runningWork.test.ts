import type { BackgroundCommand } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { commandBadge, workElapsed, workRows } from './runningWork';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 27, 10, minute)).toISOString();
const command = (id: string, overrides: Partial<BackgroundCommand> = {}): BackgroundCommand => ({
  id, name: id, command: `run ${id}`, state: 'running', startedAt: at(0), lastLine: '', outputChars: 0, ...overrides,
});

describe('the Running tab', () => {
  it('lists what runs first, oldest first, then what ended, newest first', () => {
    const rows = workRows([command('late', { startedAt: at(5) }), command('early', { startedAt: at(1) }), command('old', { state: 'done', endedAt: at(2) }), command('newer', { state: 'done', endedAt: at(9) })]);
    expect(rows.map((row) => row.id)).toEqual(['early', 'late', 'newer', 'old']);
    expect(rows.map((row) => row.live)).toEqual([true, true, false, false]);
  });

  it('holds background commands only: the sub-agents have their own tab', () => {
    expect(workRows([command('a')]).map((row) => row.key)).toEqual(['command:a']);
  });

  it('shows the last line a command printed, else the command', () => {
    const rows = workRows([command('quiet'), command('loud', { startedAt: at(1), lastLine: 'ready on :3000' })]);
    expect(rows.map((row) => row.line)).toEqual(['run quiet', 'ready on :3000']);
  });

  it('says how a command ended', () => {
    expect(commandBadge(command('x', { state: 'failed', exitCode: 2 }))).toEqual({ word: 'failed · exit 2', tone: 'err' });
    expect(commandBadge(command('x', { state: 'failed', exitCode: null })).word).toBe('failed');
    expect(commandBadge(command('x', { state: 'interrupted' })).tone).toBe('warn');
  });

  it('counts a running row up to now and an ended one to its end, in whole seconds', () => {
    const start = Date.parse(at(0));
    expect(workElapsed({ live: true, startedAt: start, endedAt: null }, start + 7400)).toBe('7s');
    expect(workElapsed({ live: false, startedAt: start, endedAt: start + 65_000 }, start + 999_999)).toBe('1m 5s');
    expect(workElapsed({ live: false, startedAt: start, endedAt: null }, start + 5000)).toBe('');
  });
});
