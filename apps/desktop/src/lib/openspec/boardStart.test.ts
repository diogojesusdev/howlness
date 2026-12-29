import { describe, expect, it, vi } from 'vitest';
import type { SessionSummary, StageNext } from '@howlness/protocol';
import type { BoardRow } from './board';
import { canStart, sharedCheckoutNote, startRows, type BoardStartApi } from './boardStart';

const session = (id: string): SessionSummary => ({ id } as SessionSummary);
const row = (id: string, next: Partial<StageNext> = {}, over: Partial<BoardRow> = {}): BoardRow => ({
  id, name: id, title: id, group: 'ready', line: '', tone: '', tasks: '', session: null, live: [],
  next: { name: 'Apply', text: 'Apply the tasks', enabled: true, waitText: null, ...next }, ...over,
});
const api = (over: Partial<BoardStartApi> = {}): BoardStartApi => ({
  stage: vi.fn(async (change: string, stage: string) => session(`${change}:${stage}`)),
  checks: vi.fn(async (change: string, names: string[]) => ({ started: [session(`${change}:${names[0]}`)], refused: [] })),
  ...over,
});

describe('starting next steps from All changes', () => {
  it('starts a stage, or the due code checks, of every row', async () => {
    const calls = api();
    const result = await startRows([row('a'), row('b', { name: 'Code Review', checks: ['Code Review', 'SonarQube'] })], calls);
    expect(result.started.map((item) => item.id)).toEqual(['a:Apply', 'b:Code Review']);
    expect(result.failed).toEqual([]);
    expect(calls.checks).toHaveBeenCalledWith('b', ['Code Review', 'SonarQube']);
  });

  it('goes on past a change the engine refuses, and says which and why', async () => {
    const calls = api({ stage: vi.fn(async (change: string) => { if (change === 'a') throw new Error('Apply is already running'); return session(change); }) });
    const steps: Array<[number, string[]]> = [];
    const result = await startRows([row('a'), row('b')], calls, (done, sessions) => steps.push([done, sessions.map((item) => item.id)]));
    expect(result.started.map((item) => item.id)).toEqual(['b']);
    expect(steps).toEqual([[1, []], [2, ['b']]]);
    expect(result.failed).toEqual([{ id: 'a', change: 'a', reason: 'Apply is already running' }]);
  });

  it('never starts a row that stopped being ready after it was ticked, nor checks that were all refused', async () => {
    const calls = api({ checks: vi.fn(async () => ({ started: [], refused: [{ name: 'SonarQube', reason: 'needs Docker' }] })) });
    const result = await startRows([row('a', {}, { group: 'working' }), row('b', { checks: ['SonarQube'] })], calls);
    expect(calls.stage).not.toHaveBeenCalled();
    expect(result.failed).toEqual([{ id: 'a', change: 'a', reason: 'its next step can no longer start' }, { id: 'b', change: 'b', reason: 'SonarQube: needs Docker' }]);
  });

  it('can start only a ready row whose next step is enabled, and warns only about several', () => {
    expect(canStart(row('a'))).toBe(true);
    expect(canStart(row('a', { enabled: false }))).toBe(false);
    expect(canStart(row('a', {}, { group: 'needs' }))).toBe(false);
    expect(sharedCheckoutNote([row('a')])).toBeNull();
    expect(sharedCheckoutNote([row('a'), row('b')])).toMatch(/one specs folder/);
    expect(sharedCheckoutNote([row('a'), row('b', {}, { ownFolder: true })])).toBeNull();
  });
});
