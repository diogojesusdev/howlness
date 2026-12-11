import { describe, expect, it } from 'vitest';
import { planStep } from './nextSteps';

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
