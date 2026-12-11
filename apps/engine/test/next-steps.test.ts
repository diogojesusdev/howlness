import { describe, expect, it } from 'vitest';
import { NEXT_ACTION_KINDS, nextActionJsonSchema, parseNextAction, resolveNextAction } from '@howlness/protocol';
import { normalizeNextSteps } from '../src/next-steps.js';

describe('next-step action registry', () => {
  it('accepts every kind with its required params and drops unknown ones', () => {
    const ok = (raw: unknown) => {
      const parsed = parseNextAction(raw);
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.action;
    };
    expect(ok({ kind: 'send_prompt', prompt: ' go ', extra: 1 })).toEqual({ kind: 'send_prompt', prompt: 'go' });
    expect(ok({ kind: 'start_session', prompt: 'p', worktree: true, model: '' })).toEqual({ kind: 'start_session', prompt: 'p', worktree: true });
    expect(ok({ kind: 'openspec_stage', stage: 'apply', change: 'c1' })).toEqual({ kind: 'openspec_stage', stage: 'apply', change: 'c1' });
    expect(ok({ kind: 'run_check', check: 'test' })).toEqual({ kind: 'run_check', check: 'test' });
    expect(ok({ kind: 'commit_and_push' })).toEqual({ kind: 'commit_and_push' });
    expect(ok({ kind: 'open_pr', draft: true })).toEqual({ kind: 'open_pr', draft: true });
    expect(ok({ kind: 'open_session', session_id: 's1' })).toEqual({ kind: 'open_session', session_id: 's1' });
    expect(ok({ kind: 'send_message', session_id: 's1', text: 'hi' })).toEqual({ kind: 'send_message', session_id: 's1', text: 'hi' });
    expect(ok({ kind: 'open_url', url: 'https://example.com/x' })).toEqual({ kind: 'open_url', url: 'https://example.com/x' });
  });

  it('refuses unknown kinds, missing params, wrong types, shell-like checks and non-http links', () => {
    const error = (raw: unknown) => {
      const parsed = parseNextAction(raw);
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ kind: 'rm_rf' })).toContain('unknown action kind');
    expect(error({ kind: 'send_prompt' })).toContain('"prompt" is required');
    expect(error({ kind: 'run_check', check: 'rm -rf /' })).toContain('must be one of');
    expect(error({ kind: 'open_pr', draft: 'yes' })).toContain('true or false');
    expect(error({ kind: 'open_url', url: 'file:///etc/passwd' })).toContain('http or https');
    expect(error({ kind: 'open_url', url: 'javascript:alert(1)' })).toContain('http or https');
    expect(error({ kind: 'send_prompt', prompt: 'x'.repeat(5000) })).toContain('longer than');
    expect(error('send_prompt')).toContain('must be an object');
  });

  it('resolves commit, push and PR to prompts for the agent, never to a command', () => {
    const effect = resolveNextAction({ kind: 'commit_and_push', message: 'Fix it' });
    expect(effect.type).toBe('message');
    expect(effect.type === 'message' && effect.text).toMatch(/Never push to the default branch, never force-push/);
    expect(resolveNextAction({ kind: 'open_pr', draft: true, title: 'T' })).toMatchObject({ type: 'message' });
    expect(resolveNextAction({ kind: 'run_check', check: 'verify' })).toMatchObject({ type: 'message' });
    expect(resolveNextAction({ kind: 'openspec_stage', stage: 'apply' })).toEqual({ type: 'stage', stage: 'apply' });
  });

  it('generates a schema that lists every kind and its params', () => {
    const schema = nextActionJsonSchema() as { properties: Record<string, { enum?: string[] }> };
    expect(schema.properties.kind!.enum).toEqual(NEXT_ACTION_KINDS);
    for (const name of ['prompt', 'check', 'session_id', 'url', 'stage', 'draft']) expect(schema.properties[name]).toBeTruthy();
  });
});

describe('normalizeNextSteps', () => {
  it('converts the older shape and keeps typed actions', () => {
    const { steps, errors } = normalizeNextSteps([
      { label: 'Here', prompt: 'do it', kind: 'here' },
      { label: 'New', prompt: 'review', kind: 'session' },
      { label: 'Docs', prompt: 'x', kind: 'open', target: 'https://example.com' },
      { action: { kind: 'run_check', check: 'lint' } },
    ]);
    expect(errors).toEqual([]);
    expect(steps.map((step) => [step.label, step.action?.kind])).toEqual([
      ['Here', 'send_prompt'], ['New', 'start_session'], ['Docs', 'open_url'], ['Run lint', 'run_check'],
    ]);
    expect(steps[1]!.action).toMatchObject({ title: 'New' });
  });

  it('drops bad steps and names them, caps at four, and checks session ids', () => {
    const exists = (id: string) => id === 'known';
    const { steps, errors } = normalizeNextSteps([
      { label: 'A', action: { kind: 'open_session', session_id: 'known' } },
      { label: 'B', action: { kind: 'open_session', session_id: 'ghost' } },
      { label: 'C', action: { kind: 'bogus' } },
      { label: 'D', prompt: 'p' }, { label: 'E', prompt: 'p' }, { label: 'F', prompt: 'p' }, { label: 'G', prompt: 'p' },
    ], { sessionExists: exists });
    expect(steps.map((step) => step.label)).toEqual(['A', 'D', 'E', 'F']);
    expect(errors.join('\n')).toContain('step 2: no session "ghost"');
    expect(errors.join('\n')).toContain('step 3: unknown action kind');
    expect(errors.join('\n')).toContain('only 4 steps are shown');
  });
});
