import { describe, expect, it } from 'vitest';
import type { NextStepItem } from '@howlness/protocol';
import { checksOfStage, nextSessionStart, nextStepsHint, planSelection, planStep, startNextSession, stepScope, toggleStepSelection } from './nextSteps';

describe('checksOfStage', () => {
  const checks = (action: NextStepItem['action']) => {
    const effect = planStep({ label: 'x', prompt: '', action }).effect;
    if (effect?.type !== 'stage') throw new Error('not a stage step');
    return checksOfStage(effect);
  };

  it('sends check steps to the Checks session and leaves the other stages as drafts', () => {
    expect(checks({ kind: 'openspec_checks', checks: 'Code review, My check' })).toEqual(['Code review', 'My check']);
    expect(checks({ kind: 'openspec_code_security' })).toEqual(['Code security']);
    expect(checks({ kind: 'openspec_sonarqube' })).toEqual(['SonarQube']);
    expect(checks({ kind: 'openspec_apply' })).toBeNull();
    expect(checks({ kind: 'openspec_open_pr' })).toBeNull();
  });
});

describe('toggleStepSelection', () => {
  const steps: NextStepItem[] = [
    { label: 'Fast fix', prompt: '', group: 'approach' },
    { label: 'Full rewrite', prompt: '', group: 'approach' },
    { label: 'Run the tests', prompt: '' },
    { label: 'Docs pass', prompt: '', group: 'docs' },
  ];

  it('picks several steps that have no group', () => {
    const one = toggleStepSelection(steps, new Set(), 'Run the tests');
    expect([...one]).toEqual(['Run the tests']);
    expect([...toggleStepSelection(steps, one, 'Fast fix')]).toEqual(['Run the tests', 'Fast fix']);
  });

  it('clears the sibling it replaces when a grouped step is picked', () => {
    const fast = toggleStepSelection(steps, new Set(), 'Fast fix');
    const full = toggleStepSelection(steps, fast, 'Full rewrite');
    expect([...full]).toEqual(['Full rewrite']);
  });

  it('leaves other groups and ungrouped steps selected', () => {
    const picked = toggleStepSelection(steps, new Set(['Run the tests', 'Fast fix']), 'Docs pass');
    expect([...picked]).toEqual(['Run the tests', 'Fast fix', 'Docs pass']);
  });

  it('deselects a step when it is clicked again', () => {
    expect([...toggleStepSelection(steps, new Set(['Full rewrite']), 'Full rewrite')]).toEqual([]);
  });
});

describe('a Next Steps session step', () => {
  it('starts the session launched by the proposing session, inheriting none of its picks', async () => {
    const calls: Array<{ payload: unknown; options: unknown }> = [];
    const host = { sessionId: 'wm-1', createSession: async (payload: unknown, options: unknown) => { calls.push({ payload, options }); } };
    await startNextSession(host, { type: 'session', prompt: 'Redesign the rail', title: 'Rail redesign', worktree: true }, 'Rail Redesign C');
    expect(calls).toEqual([{
      payload: { prompt: 'Redesign the rail', title: 'Rail redesign', worktree: true },
      options: { inheritPicks: false, launchedBy: 'wm-1' },
    }]);
  });

  it('names the session after the step when it has no title, and passes only what the step itself asks for', () => {
    expect(nextSessionStart({ type: 'session', prompt: 'do it' }, 'Do it', 'master-1')).toEqual({
      payload: { prompt: 'do it', title: 'Do it' },
      options: { inheritPicks: false, launchedBy: 'master-1' },
    });
    expect(nextSessionStart({ type: 'session', prompt: 'do it', preset: 'explorer', model: 'mock-alt' }, 'X', null)).toEqual({
      payload: { prompt: 'do it', title: 'X', model: 'mock-alt', presetId: 'explorer' },
      options: { inheritPicks: false, launchedBy: null },
    });
  });
});

describe('nextStepsHint', () => {
  it('says pick one when every step is an option of the same group', () => {
    expect(nextStepsHint([{ label: 'A', prompt: '', group: 'g' }, { label: 'B', prompt: '', group: 'g' }])).toBe('pick one');
  });

  it('says one per group when only some steps are grouped', () => {
    expect(nextStepsHint([{ label: 'A', prompt: '', group: 'g' }, { label: 'B', prompt: '' }])).toBe('one per group');
    expect(nextStepsHint([{ label: 'A', prompt: '', group: 'g' }, { label: 'B', prompt: '', group: 'h' }])).toBe('one per group');
  });

  it('keeps the old wording when nothing is grouped', () => {
    expect(nextStepsHint([{ label: 'A', prompt: '' }, { label: 'B', prompt: '' }])).toBe('pick one or more');
  });
});

describe('planStep', () => {
  it('resolves a typed action to its effect and icon', () => {
    expect(planStep({ label: 'x', prompt: '', action: { kind: 'run_check', check: 'verify' } })).toMatchObject({ effect: { type: 'message' }, icon: 'check' });
    expect(planStep({ label: 'x', prompt: '', action: { kind: 'openspec_stage', stage: 'apply' } }).effect).toEqual({ type: 'stage', stage: 'apply' });
  });

  it('keeps steps saved before actions existed working', () => {
    expect(planStep({ label: 'Here', prompt: 'do it', kind: 'here' }).effect).toEqual({ type: 'message', text: 'do it' });
    expect(planStep({ label: 'New', prompt: 'p', kind: 'session' }).effect).toEqual({ type: 'session', prompt: 'p', title: 'New' });
    expect(planStep({ label: 'Docs', prompt: '', kind: 'open', target: 'https://example.com' }).effect).toEqual({ type: 'open_url', url: 'https://example.com' });
  });

  it('refuses a stored action that is not valid any more', () => {
    const plan = planStep({ label: 'x', prompt: '', action: { kind: 'open_url', url: 'file:///etc/passwd' } });
    expect(plan.effect).toBeNull();
    expect(plan.problem).toContain('http or https');
    expect(planStep({ label: 'x', prompt: '', kind: 'open' }).effect).toBeNull();
  });
});

describe('stepScope', () => {
  it('says where each kind of step runs', () => {
    expect(stepScope({ type: 'message', text: 'go' })).toBe('this session');
    expect(stepScope({ type: 'session', prompt: 'p' })).toBe('new session');
    expect(stepScope({ type: 'session', prompt: 'p', preset: 'explorer' })).toBe('new session · explorer');
    expect(stepScope({ type: 'session', prompt: 'p', preset: 'explorer', worktree: true })).toBe('new session · explorer · worktree');
    expect(stepScope({ type: 'stage', stage: 'Apply', change: 'add-x' })).toBe('opens add-x');
    expect(stepScope({ type: 'stage', stage: 'Apply' }, 'mine')).toBe('opens mine');
    expect(stepScope({ type: 'stage_next' })).toBe('opens the change');
    expect(stepScope({ type: 'open_change', change: 'c' })).toBe('opens c');
    expect(stepScope({ type: 'open_session', sessionId: 's' })).toBe('another session');
    expect(stepScope({ type: 'message_session', sessionId: 's', text: 't' })).toBe('another session');
    expect(stepScope({ type: 'open_url', url: 'https://example.com' })).toBe('link');
  });
});


describe('planSelection', () => {
  const step = (label: string, action: NextStepItem['action']): NextStepItem => ({ label, prompt: '', action });

  it('merges message steps into one ordered prompt and keeps the rest apart', () => {
    const plan = planSelection([
      step('v', { kind: 'run_check', check: 'verify' }),
      step('r', { kind: 'openspec_code_review' }),
      step('c', { kind: 'commit_and_push' }),
      step('u', { kind: 'open_url', url: 'https://example.com' }),
    ]);
    expect(plan.message).toMatch(/^Do these 2 things in order/);
    expect(plan.message).toMatch(/1\. Run the full verification[\s\S]*2\. Commit the changes/);
    expect(plan.others.map((item) => item.effect.type)).toEqual(['stage', 'open_url']);
  });

  it('sends a single message step as it is, and none as null', () => {
    expect(planSelection([step('p', { kind: 'send_prompt', prompt: 'go' })]).message).toBe('go');
    expect(planSelection([step('s', { kind: 'openspec_apply' })]).message).toBeNull();
  });

  it('skips a step that is not valid any more', () => {
    const plan = planSelection([step('bad', { kind: 'open_url', url: 'file:///x' })]);
    expect(plan.skipped).toHaveLength(1);
    expect(plan.others).toEqual([]);
  });
});

describe('openspec actions', () => {
  it('resolve to the stage names startStage takes', () => {
    expect(planStep({ label: '', prompt: '', action: { kind: 'openspec_code_review', change: 'c' } }).effect).toEqual({ type: 'stage', stage: 'Code review', change: 'c' });
    expect(planStep({ label: '', prompt: '', action: { kind: 'openspec_open_pr' } }).effect).toEqual({ type: 'stage', stage: 'Open PR' });
    expect(planStep({ label: '', prompt: '', action: { kind: 'openspec_code_review', notes: 'Only the uncommitted changes.' } }).effect).toEqual({ type: 'stage', stage: 'Code review', notes: 'Only the uncommitted changes.' });
    expect(planStep({ label: '', prompt: '', action: { kind: 'openspec_next_stage' } }).effect).toEqual({ type: 'stage_next' });
    expect(planStep({ label: '', prompt: '', action: { kind: 'openspec_open_change' } }).effect).toEqual({ type: 'open_change' });
  });
});
