import { describe, expect, it } from 'vitest';
import type { NextStepItem } from '@howlness/protocol';
import { planSelection, planStep } from './nextSteps';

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
    expect(planStep({ label: '', prompt: '', action: { kind: 'openspec_next_stage' } }).effect).toEqual({ type: 'stage_next' });
    expect(planStep({ label: '', prompt: '', action: { kind: 'openspec_open_change' } }).effect).toEqual({ type: 'open_change' });
  });
});
