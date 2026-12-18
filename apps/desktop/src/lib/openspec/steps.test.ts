import { describe, expect, it } from 'vitest';
import type { StageAction } from '@howlness/protocol';
import { actionHint, menuActions, stepState, stepSub, STEPS, type StepInput } from './steps';

const change = (over: Partial<StepInput> = {}): StepInput => ({ stepIndex: 1, archived: false, label: 'Applying', tasks: { done: 96, total: 97 }, artifacts: [], ...over });

describe('step rail', () => {
  it('marks the steps before the current one done, and an archived change done throughout', () => {
    expect(STEPS.map((_, index) => stepState(change(), index))).toEqual(['done', 'current', 'todo']);
    expect(STEPS.map((_, index) => stepState(change({ stepIndex: 0 }), index))).toEqual(['current', 'todo', 'todo']);
    expect(STEPS.map((_, index) => stepState(change({ stepIndex: 2, archived: true }), index))).toEqual(['done', 'done', 'done']);
  });

  it('says where each step stands, as MAI does', () => {
    const verifying = change({ label: 'Verifying', artifacts: [{ id: 'verify', present: true }] });
    expect([0, 1, 2].map((index) => stepSub(verifying, index))).toEqual(['done', '96/97 tasks', 'ready to archive']);
    expect([0, 1, 2].map((index) => stepSub(change({ stepIndex: 0, label: 'Design', tasks: null }), index))).toEqual(['design', 'after Propose', 'after Apply']);
    expect(stepSub(change({ stepIndex: 0, label: 'Started', tasks: null }), 0)).toBe('started');
    expect(stepSub(change({ stepIndex: 1, label: 'Ready to archive' }), 2)).toBe('ready to archive');
    expect(stepSub(change({ stepIndex: 1, label: 'Ready to apply', tasks: null }), 1)).toBe('ready to apply');
    expect(stepSub(change({ stepIndex: 1 }), 0)).toBe('done');
    expect(stepSub(change({ stepIndex: 1, label: 'Ready to apply', tasks: null }), 2)).toBe('after Apply');
  });
});

describe('step menus', () => {
  const action = (name: string, step: StageAction['step'], over: Partial<StageAction> = {}): StageAction => ({
    name, step, kind: 'run', icon: null, enabled: true, waitText: null, running: null, lastRun: null, followUp: null, ...over,
  });
  const actions = [
    action('Propose', 'Propose'), action('Review', 'Propose'), action('Open PR', 'Propose', { kind: 'extra' }), action('Summary', 'Propose', { kind: 'extra' }),
    action('Apply', 'Apply'), action('Update change', 'Apply'), action('E2E Validation', 'Apply'), action('Code review', 'Apply'), action('Code quality', 'Apply'), action('Local env', 'Apply'), action('Feature env', 'Apply'),
    action('Sync', 'Archive'), action('Archive', 'Archive'),
  ];

  it('lists the actions of a step: its own first, then the others without the Next one and without the checks', () => {
    expect(menuActions(actions, 'Propose', 'Review').map((item) => item.name)).toEqual(['Propose', 'Open PR', 'Summary']);
    // Local env and Feature env stay: nothing else starts them before env.json exists.
    expect(menuActions(actions, 'Apply', 'Archive').map((item) => item.name)).toEqual(['Apply', 'Update change', 'Local env', 'Feature env']);
    expect(menuActions(actions, 'Archive', null).map((item) => item.name)).toEqual(['Sync', 'Archive']);
    expect(menuActions([...actions, action('Lint check', 'Apply')], 'Apply', 'Apply', ['Lint check']).map((item) => item.name)).toEqual(['Apply', 'Update change', 'Local env', 'Feature env']);
  });

  it('puts a step\'s own action first even when it is the Next one', () => {
    // Apply is the next stage (tasks left): its menu must lead with Apply, wherever the engine lists it.
    expect(menuActions(actions, 'Apply', 'Apply').map((item) => item.name)).toEqual(['Apply', 'Update change', 'Local env', 'Feature env']);
    // Sync runs before Archive, so Archive's menu keeps that order instead of leading with its own action.
    expect(menuActions(actions, 'Archive', 'Archive').map((item) => item.name)).toEqual(['Sync', 'Archive']);
    expect(menuActions(actions, 'Archive', 'Sync').map((item) => item.name)).toEqual(['Archive']);
    const shuffled = [action('Update change', 'Apply'), action('Local env', 'Apply'), action('Apply', 'Apply'), action('Feature env', 'Apply')];
    expect(menuActions(shuffled, 'Apply', 'Apply').map((item) => item.name)).toEqual(['Apply', 'Update change', 'Local env', 'Feature env']);
    // Nothing to lead with when the engine offers no action of the step's own name.
    expect(menuActions(actions.filter((item) => item.name !== 'Apply'), 'Apply', 'Update change').map((item) => item.name)).toEqual(['Local env', 'Feature env']);
  });

  it('hints what is going on: working, needs you, again, or why it waits', () => {
    expect(actionHint(action('Apply', 'Apply', { running: { sessionId: 's', state: 'running' } }))).toBe('working');
    expect(actionHint(action('Apply', 'Apply', { running: { sessionId: 's', state: 'needs' } }))).toBe('needs you');
    expect(actionHint(action('Sync', 'Archive', { enabled: false, waitText: 'waits until Apply has finished' }))).toBe('waits until Apply has finished');
    expect(actionHint(action('Apply', 'Apply', { enabled: false, waitText: 'review.md does not pass yet' }))).toBe('review.md does not pass yet');
    expect(actionHint(action('Review', 'Propose', { followUp: { done: true, sessions: 1, reason: 'Review already ran' } }))).toBe('again');
    expect(actionHint(action('Review', 'Propose'))).toBe('');
  });
});
