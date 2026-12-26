import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { changeCostSessions, creditsByStep, RemovedCosts, removedCostOf } from '../../src/features/openspec/cost.js';
import { mergeStages, parseCustomStages } from '../../src/features/openspec/custom.js';
import { tempDir } from '../helpers/tmp.js';

const session = (id: string, costUsd: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 's', title: id, kind: 'work', state: 'idle', createdAt: '2026-12-01T09:00:00Z', updatedAt: '2026-12-01T09:00:00Z',
  cwd: '.', costUsd, tokens: 0, ...extra,
});

const tagged = (change: string, stage: string | null) => ({ openspec: { change, stage } });

describe('creditsByStep', () => {
  const byStage = (items: Array<[number, string | null]>) => items.map(([costUsd, stage]) => ({ costUsd, stage }));

  it('adds up each step, rounded, with sessions of no known stage as other', () => {
    const cost = creditsByStep(byStage([
      [1.23456, 'Propose'], [0.5, 'Review'], [2, 'Apply'], [0.25, 'Code review'], [1, 'Sync'], [0.3, null], [0.2, 'Mystery'],
    ]), (item) => item.stage);
    expect(cost).toMatchObject({
      steps: [{ step: 'Propose', usd: 1.7346 }, { step: 'Apply', usd: 2.25 }, { step: 'Archive', usd: 1 }],
      other: 0.5,
      total: 5.4846,
    });
  });

  it('ignores sessions that cost nothing, less than nothing or not a number', () => {
    const cost = creditsByStep(byStage([[0, 'Apply'], [-5, 'Apply'], [Number.NaN, 'Apply'], [0.1, 'Apply']]), (item) => item.stage);
    expect(cost.steps[1]).toEqual({ step: 'Apply', usd: 0.1 });
    expect(cost.total).toBe(0.1);
    expect(creditsByStep([], () => null)).toMatchObject({ steps: [{ step: 'Propose', usd: 0 }, { step: 'Apply', usd: 0 }, { step: 'Archive', usd: 0 }], other: 0, total: 0 });
  });

  it('counts a custom stage on its step when the folder\'s stages are given', () => {
    const items = byStage([[1, 'SonarQube'], [2, 'Market fit']]);
    const stages = mergeStages([], parseCustomStages([{ name: 'SonarQube', task: 'x', check: true }, { name: 'Market fit', step: 'Propose', task: 'y' }]));
    expect(creditsByStep(items, (item) => item.stage)).toMatchObject({ other: 3, total: 3 });
    expect(creditsByStep(items, (item) => item.stage, stages)).toMatchObject({
      steps: [{ step: 'Propose', usd: 2 }, { step: 'Apply', usd: 1 }, { step: 'Archive', usd: 0 }], other: 0, total: 3,
    });
  });

  it('adds Copilot credits per step, separately from dollars', () => {
    const cost = creditsByStep([
      { costUsd: 0, credits: 12.5, stage: 'Apply' },
      { costUsd: 0, credits: 4.004, stage: 'Apply' },
      { costUsd: 1, credits: 2, stage: 'Propose' },
      { costUsd: 0, credits: 1, stage: null },
    ], (item) => item.stage);
    expect(cost).toMatchObject({
      steps: [{ step: 'Propose', usd: 1, credits: 2 }, { step: 'Apply', usd: 0, credits: 16.5 }, { step: 'Archive', usd: 0 }],
      other: 0,
      total: 1,
      credits: 19.5,
    });
  });

  it('leaves credits out when no session reported any', () => {
    const cost = creditsByStep([{ costUsd: 2, credits: 0, stage: 'Apply' }, { costUsd: 1, stage: 'Apply' }], (item) => item.stage);
    expect(cost).toMatchObject({ steps: [{ step: 'Propose', usd: 0 }, { step: 'Apply', usd: 3 }, { step: 'Archive', usd: 0 }], other: 0, total: 3 });
  });
});

describe('per-session breakdown of a change', () => {
  it('lists every costed session, most credits first, with deleted sessions as one row', () => {
    const cost = creditsByStep([
      { id: 'a', title: 'Apply run', costUsd: 0, credits: 12.5, stage: 'Apply' },
      { id: 'b', title: 'Propose run', costUsd: 0, credits: 40.004, stage: 'Propose' },
      { id: 'c', title: 'Free', costUsd: 0, stage: 'Apply' },
      { title: 'x', costUsd: 0, credits: 1, stage: 'Apply' },
      { title: 'y', costUsd: 0, credits: 2, stage: 'Review' },
    ], (item) => item.stage);
    expect(cost.credits).toBe(55.5);
    expect(cost.sessions).toEqual([
      { id: 'b', title: 'Propose run', stage: 'Propose', usd: 0, credits: 40.0 },
      { id: 'a', title: 'Apply run', stage: 'Apply', usd: 0, credits: 12.5 },
      { title: 'Deleted sessions', stage: null, usd: 0, credits: 3, removed: true },
    ]);
    // the rows add up to the total
    expect(cost.sessions!.reduce((sum, row) => sum + (row.credits ?? 0), 0)).toBeCloseTo(cost.credits!, 2);
  });
});

describe('changeCostSessions', () => {
  it('takes the change\'s tagged sessions, archived ones too, and the subagents under them', () => {
    const all = [
      session('apply', 1, tagged('c1', 'Apply')),
      session('dev', 2, { parentId: 'apply' }),
      session('dev-helper', 0.5, { parentId: 'dev' }),
      session('review', 3, { ...tagged('c1', 'Review'), archivedAt: '2026-12-02T00:00:00Z' }),
      session('orch', 0.1, tagged('c1', null)),
      session('own-tag', 0.7, { ...tagged('c1', 'Code review'), parentId: 'apply' }),
      session('other', 9, tagged('c2', 'Apply')),
      session('other-dev', 4, { parentId: 'other' }),
      session('lone', 7),
      session('orphan', 6, { parentId: 'missing' }),
    ];
    expect(changeCostSessions(all, 'c1')).toMatchObject([
      { costUsd: 1, stage: 'Apply' },
      { costUsd: 2, stage: 'Apply' },
      { costUsd: 0.5, stage: 'Apply' },
      { costUsd: 3, stage: 'Review' },
      { costUsd: 0.1, stage: null },
      { costUsd: 0.7, stage: 'Code review' },
    ]);
    expect(changeCostSessions(all, 'c2')).toMatchObject([{ costUsd: 9, stage: 'Apply' }, { costUsd: 4, stage: 'Apply' }]);
    expect(changeCostSessions(all, 'c3')).toEqual([]);
  });

  it('stops at a parent loop instead of hanging', () => {
    const all = [session('a', 1, { parentId: 'b' }), session('b', 1, { parentId: 'a' })];
    expect(changeCostSessions(all, 'c1')).toEqual([]);
  });

  it('carries a Copilot session\'s credits beside its dollars', () => {
    const all = [session('cop', 0, { ...tagged('c1', 'Apply'), credits: 9.25 }), session('pi', 1, tagged('c1', 'Apply'))];
    expect(changeCostSessions(all, 'c1')).toMatchObject([{ costUsd: 0, credits: 9.25, stage: 'Apply' }, { costUsd: 1, stage: 'Apply' }]);
  });
});

describe('the cost of deleted sessions', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

  const all = [
    session('apply', 1, tagged('c1', 'Apply')),
    session('dev', 2, { parentId: 'apply' }),
    session('lone', 7),
  ];

  it('belongs to the change and stage of the session, or of its tagged parent', () => {
    expect(removedCostOf(all[0]!, all)).toEqual({ change: 'c1', stage: 'Apply', costUsd: 1 });
    expect(removedCostOf(all[1]!, all)).toEqual({ change: 'c1', stage: 'Apply', costUsd: 2 });
    expect(removedCostOf(all[2]!, all)).toBeNull();
    expect(removedCostOf(session('free', 0, tagged('c1', 'Apply')), all)).toBeNull();
    expect(removedCostOf(session('cop', 0, { ...tagged('c1', 'Apply'), credits: 3 }), all)).toEqual({ change: 'c1', stage: 'Apply', costUsd: 0, credits: 3 });
  });

  it('is kept per change and stage across restarts, so the change total does not drop', () => {
    const dir = tempDir('removed-cost-');
    dirs.push(dir);
    const store = new RemovedCosts({ dir: () => dir });
    expect(store.add('scope_a', all[1]!, all)).toBe('c1');
    expect(store.add('scope_a', all[0]!, all)).toBe('c1');
    expect(store.add('scope_a', all[2]!, all)).toBeNull();
    expect(store.add('scope_a', session('orch', 0.5, tagged('c1', null)), [])).toBe('c1');

    const again = new RemovedCosts({ dir: () => dir });
    expect(again.items('scope_a', 'c1')).toEqual([{ costUsd: 3, stage: 'Apply' }, { costUsd: 0.5, stage: null }]);
    expect(again.items('scope_a', 'c2')).toEqual([]);
    expect(again.items('scope_b', 'c1')).toEqual([]);
    expect(creditsByStep([...changeCostSessions([session('rest', 4, tagged('c1', 'Review'))], 'c1'), ...again.items('scope_a', 'c1')], (item) => item.stage).total).toBe(7.5);

    again.remove('scope_a');
    expect(new RemovedCosts({ dir: () => dir }).items('scope_a', 'c1')).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'scope_a.json'))).toBe(false);
  });

  it('keeps a cleared session\'s cost in the total while the zeroed session drops out of the breakdown', () => {
    const dir = tempDir('removed-cost-');
    dirs.push(dir);
    const store = new RemovedCosts({ dir: () => dir });
    const before = session('cm', 1.25, { ...tagged('c1', null), tokens: 900 });
    const after = [session('cm', 0, { ...tagged('c1', null), tokens: 0 })];
    expect(store.add('scope_clear', before, [before])).toBe('c1');
    const cost = creditsByStep([...changeCostSessions(after, 'c1'), ...store.items('scope_clear', 'c1')], (item) => item.stage);
    expect(cost).toMatchObject({ total: 1.25, other: 1.25 });
    expect(cost.sessions).toEqual([{ title: 'Deleted sessions', stage: null, usd: 1.25, removed: true }]);
  });

  it('ignores a scope id that is not a plain id', () => {
    const dir = tempDir('removed-cost-');
    dirs.push(dir);
    const store = new RemovedCosts({ dir: () => dir });
    expect(store.add('../evil', all[0]!, all)).toBeNull();
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('keeps credits beside dollars, and reads a file written before credits existed', () => {
    const dir = tempDir('removed-cost-');
    dirs.push(dir);
    const store = new RemovedCosts({ dir: () => dir });
    expect(store.add('scope_c', session('cop', 0, { ...tagged('c1', 'Apply'), credits: 7.5 }), [])).toBe('c1');

    const again = new RemovedCosts({ dir: () => dir });
    expect(again.items('scope_c', 'c1')).toEqual([{ costUsd: 0, credits: 7.5, stage: 'Apply' }]);
    expect(creditsByStep(again.items('scope_c', 'c1'), (item) => item.stage)).toMatchObject({ credits: 7.5, total: 0 });

    fs.writeFileSync(path.join(dir, 'scope_d.json'), JSON.stringify({ c1: { Apply: 2, '': 1.5 } }));
    expect(new RemovedCosts({ dir: () => dir }).items('scope_d', 'c1')).toEqual([{ costUsd: 2, stage: 'Apply' }, { costUsd: 1.5, stage: null }]);
  });
});