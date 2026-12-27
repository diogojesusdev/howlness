import type { BackgroundCommand, SubagentInfo } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { commandBadge, workRows } from './runningWork';
import { subagentRows } from './subagentGroup';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 27, 10, minute)).toISOString();
const command = (id: string, overrides: Partial<BackgroundCommand> = {}): BackgroundCommand => ({
  id, name: id, command: `run ${id}`, state: 'running', startedAt: at(0), lastLine: '', outputChars: 0, ...overrides,
});
const agent = (childId: string, overrides: Partial<SubagentInfo> = {}): SubagentInfo => ({
  childId, parentId: 'p', name: childId, task: `look at\n${childId}`, state: 'done', startedAt: at(0), tokens: 0, toolCalls: 0, ...overrides,
});

describe('the Running tab', () => {
  it('lists what runs first, oldest first, then what ended, newest first, commands and sub-agents together', () => {
    const rows = workRows(
      [command('late', { startedAt: at(5) }), command('early', { startedAt: at(1) }), command('old', { state: 'done', endedAt: at(2) })],
      subagentRows([agent('newer', { endedAt: at(9) })], []),
    );
    expect(rows.map((row) => row.id)).toEqual(['early', 'late', 'newer', 'old']);
    expect(rows.map((row) => row.live)).toEqual([true, true, false, false]);
  });

  it('shows the last line a command printed, else the command, and what a sub-agent was asked or answered', () => {
    const rows = workRows(
      [command('quiet'), command('loud', { startedAt: at(1), lastLine: 'ready on :3000' })],
      subagentRows([agent('a', { endedAt: at(3) }), agent('b', { endedAt: at(2), text: 'Found\n\nit.' })], []),
    );
    expect(rows.map((row) => row.line)).toEqual(['run quiet', 'ready on :3000', 'look at a', 'Found it.']);
  });

  it('says how a command ended', () => {
    expect(commandBadge(command('x', { state: 'failed', exitCode: 2 }))).toEqual({ word: 'failed · exit 2', tone: 'err' });
    expect(commandBadge(command('x', { state: 'failed', exitCode: null })).word).toBe('failed');
    expect(commandBadge(command('x', { state: 'interrupted' })).tone).toBe('warn');
  });
});
