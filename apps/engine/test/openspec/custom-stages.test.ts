import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { checkNames, checkStates } from '../../src/features/openspec/checks.js';
import { mergeStages, parseCustomStages } from '../../src/features/openspec/custom.js';
import {
  actionEnabled,
  actionWaitText,
  coordinationGate,
  extraStageMinStep,
  STAGES,
  stageByName,
  stageInfos,
  stageView,
  stepOfAction,
  type StageChange,
} from '../../src/features/openspec/stages.js';
import { OpenSpecState, sanitizeScopeSettings } from '../../src/features/openspec/state.js';
import { SUMMARY_STAGE } from '../../src/features/openspec/summary.js';
import { tempDir } from '../helpers/tmp.js';

const T0 = Date.parse('2026-12-08T10:00:00Z');

const custom = parseCustomStages([
  { name: 'SonarQube', step: 'Apply', task: 'Scan {change}', check: true, icon: '📡' },
  { name: 'Market fit', step: 'Propose', task: 'Judge {change}', icon: '💡' },
  { name: 'Release notes', step: 'Archive', task: 'Write notes for {change}' },
  { name: 'Smoke test', step: 'Apply', task: 'Smoke {change}' },
]);
const stages = mergeStages([], custom);

const at = (step: number, extra: Partial<StageChange> = {}): StageChange => ({
  name: 'c', step, tasks: step >= 3 ? { done: step >= 4 ? 4 : 1, total: 4 } : null, artifacts: ['proposal', 'design', 'tasks'], files: [], ...extra,
});

const session = (id: string, stage: string | null, state: SessionSummary['state'], extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 's', title: id, kind: 'work', state, createdAt: new Date(T0 - 60_000).toISOString(), updatedAt: new Date(T0).toISOString(),
  cwd: '.', costUsd: 0, tokens: 0, openspec: { change: 'c', stage }, ...extra,
});

describe('custom stage gates', () => {
  it('need code for a check, the proposal for a Propose stage, the tasks for Apply and every task for Archive', () => {
    expect(custom.map((item) => extraStageMinStep(stageByName(item.name, stages)!))).toEqual([3, 1, 4, 3]);
    expect(extraStageMinStep(SUMMARY_STAGE)).toBe(1);
  });

  it('enable each custom stage from its step on, with the matching wait text', () => {
    const cases: Array<[string, number, string]> = [
      ['SonarQube', 3, 'needs code to check: run Apply first'],
      ['Market fit', 1, 'needs the proposal first (run Propose)'],
      ['Smoke test', 3, 'needs tasks.md (run Propose, then Review)'],
      ['Release notes', 4, 'waits until Apply has finished'],
    ];
    for (const [name, min, wait] of cases) {
      expect(actionEnabled(name, at(min - 1), false, stages), name).toBe(false);
      expect(actionWaitText(name, at(min - 1), stages), name).toBe(wait);
      expect(actionEnabled(name, at(min), false, stages), name).toBe(true);
      expect(actionEnabled(name, at(min), true, stages), `${name} busy`).toBe(false);
    }
    expect(actionEnabled('SonarQube', at(5, { allDone: true }), false, stages)).toBe(false);
  });

  it('are unknown without the folder\'s stages', () => {
    expect(actionEnabled('SonarQube', at(4))).toBe(false);
    expect(actionWaitText('SonarQube', at(4))).toBe('not available yet');
    expect(stepOfAction('SonarQube')).toBe(-1);
  });

  it('give a custom stage the step it names; built-ins keep theirs', () => {
    expect(stepOfAction('Market fit', stages)).toBe(0);
    expect(stepOfAction('SonarQube', stages)).toBe(1);
    expect(stepOfAction('Release notes', stages)).toBe(2);
    expect(stepOfAction('Code review', stages)).toBe(1);
    expect(stepOfAction('Nope', stages)).toBe(-1);
  });

  it('apply to a coordinating agent too', () => {
    expect(coordinationGate('SonarQube', at(2), stages)).toBe('needs code to check: run Apply first');
    expect(coordinationGate('SonarQube', at(3), stages)).toBeNull();
    expect(coordinationGate('Market fit', at(1), stages)).toBeNull();
    expect(coordinationGate('SonarQube', at(3))).toBe('not available yet');
    expect(coordinationGate('SonarQube', at(5, { allDone: true }), stages)).toBe('the change is already archived');
  });
});

describe('the stage view with custom stages', () => {
  it('lists the custom actions after the built-ins and the Summary, with their icons', () => {
    const all = mergeStages([], custom, [SUMMARY_STAGE]);
    const view = stageView(at(3), [], all);
    expect(view.actions.map((action) => action.name)).toEqual([
      'Propose', 'Review', 'Open PR', 'Apply', 'Update change', 'Code review', 'Code quality', 'Sync', 'Archive',
      'Summary', 'SonarQube', 'Market fit', 'Release notes', 'Smoke test',
    ]);
    expect(view.actions.find((action) => action.name === 'SonarQube')).toMatchObject({ step: 'Apply', kind: 'run', icon: '📡', enabled: true, waitText: null });
    expect(view.actions.find((action) => action.name === 'Summary')).toMatchObject({ step: 'Propose', kind: 'extra', icon: '📝', enabled: true });
    expect(view.actions.find((action) => action.name === 'Release notes')).toMatchObject({ step: 'Archive', kind: 'extra', icon: null, enabled: false, waitText: 'waits until Apply has finished' });
    expect(stageView(at(3), []).actions.map((action) => action.name)).not.toContain('SonarQube');
  });

  it('shows a running custom stage on its step and blocks a second one', () => {
    const view = stageView(at(3), [session('sq1', 'SonarQube', 'running')], stages);
    expect(view.actions.find((action) => action.name === 'SonarQube')).toMatchObject({
      enabled: false, waitText: 'SonarQube is already running', running: { sessionId: 'sq1', state: 'running' },
    });
    expect(view.activity).toEqual([{ step: 'Apply', state: 'running', sessionId: 'sq1', stage: 'SonarQube' }]);
  });

  it('describes the custom stages for the settings panel', () => {
    const info = stageInfos(mergeStages([custom[0]!], [custom[1]!]));
    expect(info.find((item) => item.name === 'SonarQube')).toMatchObject({ custom: 'global', check: true, icon: '📡', kind: 'run', template: 'Scan {change}' });
    expect(info.find((item) => item.name === 'Market fit')).toMatchObject({ custom: 'scope', check: false, step: 'Propose' });
    expect(info.find((item) => item.name === 'Apply')).toMatchObject({ custom: null });
  });
});

describe('custom check stages in the Checks strip', () => {
  it('join the built-in checks with their icon and state', () => {
    const names = checkNames(stages);
    expect(names).toEqual(['Code review', 'Code quality', 'SonarQube']);
    const finished = session('sq1', 'SonarQube', 'idle');
    const checks = checkStates(at(3), [finished], [], [], names, stages);
    // The two built-in code checks are one row now; a custom check stage keeps its own.
    expect(checks.map((check) => check.name)).toEqual(['Code review & quality', 'SonarQube']);
    expect(checks[1]).toMatchObject({ name: 'SonarQube', icon: '📡', enabled: true, run: { kind: 'fresh', sessionId: 'sq1' }, running: null });
    const stale = checkStates(at(3), [finished], [{ name: 'repo', changedAt: T0 + 60_000 }], ['SonarQube'], names, stages);
    expect(stale[0]).toMatchObject({ name: 'SonarQube', run: { kind: 'stale', sources: ['repo'] } });
  });

  it('wait like the other checks when they cannot start', () => {
    const names = checkNames(stages);
    const checks = checkStates(at(3), [session('sq1', 'SonarQube', 'running')], [], [], names, stages);
    expect(checks[1]).toMatchObject({ enabled: false, waitText: 'SonarQube is already running', running: { sessionId: 'sq1', state: 'running' } });
  });
});

describe('OpenSpecState with custom stages', () => {
  let dir = '';
  beforeEach(() => {
    dir = tempDir('openspec-custom-state-');
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const library = () => [
    { name: 'Lint', step: 'Apply', task: 'Lint {change}', check: true },
    { name: 'Apply', task: 'not allowed' },
    { name: 'Docs', step: 'Archive', task: 'Docs for {change}' },
  ];

  it('offers the built-ins, the Summary, the valid library stages and the folder\'s own', () => {
    const state = new OpenSpecState({ dir: () => dir, library });
    expect(state.library().map((item) => item.name)).toEqual(['Lint', 'Docs']);
    expect(state.stages('scope_a').map((item) => item.name)).toEqual([...STAGES.map((item) => item.name), 'Summary', 'Lint', 'Docs']);
    state.setCustomStages('scope_a', [{ name: 'LINT', task: 'Folder lint {change}' }, { name: 'Mine', task: 'Mine {change}' }]);
    const merged = state.stages('scope_a').filter((item) => item.custom);
    expect(merged.map((item) => [item.name, item.custom])).toEqual([['Docs', 'global'], ['LINT', 'scope'], ['Mine', 'scope']]);
    expect(new OpenSpecState({ dir: () => dir, library }).get('scope_a').customStages.map((item) => item.name)).toEqual(['LINT', 'Mine']);
    expect(state.stages('scope_b').map((item) => item.name)).toContain('Lint');
  });

  it('keeps skills and templates for custom stages and the Summary, and refuses unknown stages', () => {
    const state = new OpenSpecState({ dir: () => dir, library });
    state.setCustomStages('scope_a', [{ name: 'Mine', task: 'Mine {change}' }]);
    state.setSkill('scope_a', 'Summary', 'my-summary');
    state.setSkill('scope_a', 'Lint', '');
    state.setTemplate('scope_a', 'Mine', 'Mine again {change}');
    state.setTemplate('scope_a', 'Docs', 'Docs {change}');
    expect(() => state.setSkill('scope_a', 'Nope', 'x')).toThrow(/Unknown stage: Nope/);
    expect(() => state.setTemplate('scope_a', 'Nope', 'x')).toThrow(/Unknown stage: Nope/);
    const again = new OpenSpecState({ dir: () => dir, library }).get('scope_a');
    expect(again).toMatchObject({ skills: { Summary: 'my-summary', Lint: '' }, templates: { Mine: 'Mine again {change}', Docs: 'Docs {change}' } });
    // Without the library, its stages' choices are dropped from the file as it is read.
    const bare = new OpenSpecState({ dir: () => dir }).get('scope_a');
    expect(bare.skills).toEqual({ Summary: 'my-summary' });
    expect(bare.templates).toEqual({ Mine: 'Mine again {change}' });
  });

  it('validates the custom stages of a patch before a template for them in the same patch', () => {
    const state = new OpenSpecState({ dir: () => dir });
    const status = (() => {
      try {
        state.update('scope_a', { customStages: [{ name: 'Apply', task: 'x' }] });
      } catch (error) {
        return (error as { status?: number; message: string });
      }
      return null;
    })();
    expect(status).toMatchObject({ status: 400, message: 'Stage 1: "Apply" is a built-in stage: pick another name' });
    expect(state.get('scope_a').customStages).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'scope_a.json'))).toBe(false);
    const next = state.update('scope_a', { customStages: [{ name: 'Mine', task: 'Mine {change}' }], templates: { Mine: 'Edited {change}' }, skills: { Mine: 'mine-skill' } });
    expect(next).toMatchObject({ customStages: [{ name: 'Mine', task: 'Mine {change}' }], templates: { Mine: 'Edited {change}' }, skills: { Mine: 'mine-skill' } });
  });

  it('sanitizes a hand-edited file: library stages passed by name and the file\'s own stages are known', () => {
    const value = sanitizeScopeSettings({
      templates: { Lib: 'a', Nope: 'b', Summary: 's', Own: 'o' },
      skills: { Lib: 'x', Gone: 'y' },
      customStages: [{ name: 'Own', task: 'Own {change}' }, { name: 'Review', task: 'x' }],
    }, ['Lib']);
    expect(value.templates).toEqual({ Lib: 'a', Summary: 's', Own: 'o' });
    expect(value.skills).toEqual({ Lib: 'x' });
    expect(value.customStages.map((item) => item.name)).toEqual(['Own']);
  });
});
