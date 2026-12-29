import { describe, expect, it } from 'vitest';
import { MAX_NEXT_STEPS, NEXT_ACTION_KINDS, NEXT_STEP_GROUP_MAX, NEXT_STEP_HINT_MAX, nextActionJsonSchema, nextActionKey, parseNextAction, resolveNextAction, type NextStepCandidate, type NextStepItem } from '@howlness/protocol';
import { normalizeNextSteps, pinNextSteps } from '../src/next-steps.js';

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
    expect(ok({ kind: 'openspec_relink_services', change: 'c1' })).toEqual({ kind: 'openspec_relink_services', change: 'c1' });
  });

  it('refuses unknown kinds, missing params, wrong types, shell-like checks and non-http links', () => {
    const error = (raw: unknown) => {
      const parsed = parseNextAction(raw);
      return parsed.ok ? null : parsed.error;
    };
    expect(error({ kind: 'rm_rf' })).toContain('unknown action kind');
    expect(error({ kind: 'send_prompt' })).toContain('"prompt" is required');
    expect(error({ kind: 'send_prompt', prompt_raw: 'x' })).toContain('accepted fields for send_prompt: prompt (required)');
    expect(error({ kind: 'send_prompt', prompt_raw: 'x' })).toContain('unexpected fields: prompt_raw');
    expect(error({ kind: 'run_check', check: 'rm -rf /' })).toContain('must be one of');
    expect(error({ kind: 'open_pr', draft: 'yes' })).toContain('accepted fields for open_pr: title, draft');
    expect(error({ kind: 'open_pr', draft: 'yes' })).toContain('true or false');
    expect(error({ kind: 'open_url', url: 'file:///etc/passwd' })).toContain('http or https');
    expect(error({ kind: 'open_url', url: 'javascript:alert(1)' })).toContain('http or https');
    expect(error({ kind: 'send_prompt', prompt: 'x'.repeat(5000) })).toContain('longer than');
    expect(error('send_prompt')).toContain('must be an object');
    expect(error('send_prompt')).toContain('"kind":"send_prompt"');
  });

  it('resolves commit, push and PR to prompts for the agent, never to a command', () => {
    const effect = resolveNextAction({ kind: 'commit_and_push', message: 'Fix it' });
    expect(effect.type).toBe('message');
    expect(effect.type === 'message' && effect.text).toMatch(/Never push to the default branch, never force-push/);
    expect(resolveNextAction({ kind: 'open_pr', draft: true, title: 'T' })).toMatchObject({ type: 'message' });
    expect(resolveNextAction({ kind: 'run_check', check: 'verify' })).toMatchObject({ type: 'message' });
    expect(resolveNextAction({ kind: 'openspec_stage', stage: 'apply' })).toEqual({ type: 'stage', stage: 'apply' });
    expect(resolveNextAction({ kind: 'openspec_relink_services', change: 'c1' })).toEqual({ type: 'relink_services', change: 'c1' });
  });

  it('gives a stage the same key whether it is named by kind or by stage name', () => {
    expect(nextActionKey({ kind: 'openspec_apply' })).toBe(nextActionKey({ kind: 'openspec_stage', stage: 'apply' }));
    expect(nextActionKey({ kind: 'openspec_update_change' })).toBe(nextActionKey({ kind: 'openspec_stage', stage: 'Update change' }));
    expect(nextActionKey({ kind: 'openspec_next_stage' })).not.toBe(nextActionKey({ kind: 'openspec_stage', stage: 'next' }));
    expect(nextActionKey({ kind: 'run_check', check: 'test' })).not.toBe(nextActionKey({ kind: 'run_check', check: 'lint' }));
  });

  it('generates a schema that lists every kind and its params', () => {
    const schema = nextActionJsonSchema() as { description: string; properties: Record<string, { enum?: string[]; description?: string }> };
    // The internal kinds (another tool or the app's own state makes them) are not listed for the model.
    expect(schema.properties.kind!.enum).toEqual(NEXT_ACTION_KINDS.filter((kind) => kind !== 'capability' && kind !== 'openspec_relink_services' && kind !== 'openspec_mark_deployed'));
    for (const name of ['prompt', 'check', 'session_id', 'url', 'stage', 'draft']) expect(schema.properties[name]).toBeTruthy();
    expect(schema.description).toContain('start_session');
    expect(schema.properties.prompt!.description).toContain('action.prompt');
  });
});

describe('normalizeNextSteps', () => {
  it('refuses the step kinds only the app makes', () => {
    const { steps, errors } = normalizeNextSteps([{ label: 'Re-link', action: { kind: 'openspec_relink_services' } }], { openspec: () => ({ enabled: true, change: 'c1' }) });
    expect(steps).toEqual([]);
    expect(errors[0]).toMatch(/openspec_relink_services is made by the change/);
  });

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

  it('keeps a trimmed hint, caps it, and leaves an absent or empty one out', () => {
    const long = `  ${'x'.repeat(NEXT_STEP_HINT_MAX + 20)}  `;
    const { steps, errors } = normalizeNextSteps([
      { label: 'A', hint: '  Runs verify here and reports back.  ', action: { kind: 'run_check', check: 'verify' } },
      { label: 'B', hint: long, prompt: 'p' },
      { label: 'C', hint: '   ', prompt: 'p' },
      { label: 'D', hint: 42, prompt: 'p' },
    ]);
    expect(errors).toEqual([]);
    expect(steps[0]!.hint).toBe('Runs verify here and reports back.');
    expect(steps[1]!.hint).toHaveLength(NEXT_STEP_HINT_MAX);
    expect(steps[2]).not.toHaveProperty('hint');
    expect(steps[3]).not.toHaveProperty('hint');
  });

  it('keeps a trimmed group, caps it, and leaves an absent or empty one out', () => {
    const long = `  ${'g'.repeat(NEXT_STEP_GROUP_MAX + 20)}  `;
    const { steps, errors } = normalizeNextSteps([
      { label: 'A', group: '  approach  ', prompt: 'p' },
      { label: 'B', group: long, prompt: 'p' },
      { label: 'C', group: '   ', prompt: 'p' },
      { label: 'D', group: 42, prompt: 'p' },
    ]);
    expect(errors).toEqual([]);
    expect(steps[0]!.group).toBe('approach');
    expect(steps[1]!.group).toHaveLength(NEXT_STEP_GROUP_MAX);
    expect(steps[2]).not.toHaveProperty('group');
    expect(steps[3]).not.toHaveProperty('group');
  });

  it('leaves two steps of the same group both named by it', () => {
    const { steps } = normalizeNextSteps([
      { label: 'Fast', group: 'approach', prompt: 'p' },
      { label: 'Slow', group: 'approach', prompt: 'p' },
    ]);
    expect(steps.map((step) => step.group)).toEqual(['approach', 'approach']);
  });

  it('leaves a step that has no hint exactly as it was', () => {
    const { steps } = normalizeNextSteps([{ label: 'E', prompt: 'p' }]);
    expect(steps).toEqual([{ label: 'E', prompt: 'p', action: { kind: 'send_prompt', prompt: 'p' } }]);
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

describe('openspec actions', () => {
  const inSpec = (change: string | null) => ({ openspec: () => ({ enabled: true, change }) });

  it('are offered in an OpenSpec folder, with the change of the session or their own', () => {
    const steps = [
      { label: 'Review', action: { kind: 'openspec_code_review' } },
      { label: 'Sonar', action: { kind: 'openspec_sonarqube', change: 'other' } },
      { label: 'Next', action: { kind: 'openspec_next_stage' } },
    ];
    const ok = normalizeNextSteps(steps, inSpec('mine'));
    expect(ok.errors).toEqual([]);
    expect(ok.steps.map((step) => step.action?.kind)).toEqual(['openspec_code_review', 'openspec_sonarqube', 'openspec_next_stage']);
    expect(ok.steps[0]!.prompt).toBe('Start the Code review stage in a new session');
  });

  it('are refused outside OpenSpec, and without a change', () => {
    const outside = normalizeNextSteps([{ label: 'a', action: { kind: 'openspec_apply' } }], { openspec: () => ({ enabled: false, change: null }) });
    expect(outside.steps).toEqual([]);
    expect(outside.errors[0]).toContain('only works in a folder that uses OpenSpec');
    const noChange = normalizeNextSteps([{ label: 'a', action: { kind: 'openspec_apply' } }, { label: 'b', action: { kind: 'openspec_apply', change: 'x' } }], inSpec(null));
    expect(noChange.steps.map((step) => step.label)).toEqual(['b']);
    expect(noChange.errors[0]).toContain('needs a "change"');
  });

  it('map to the stage names of the registry', () => {
    expect(resolveNextAction({ kind: 'openspec_code_quality' })).toEqual({ type: 'stage', stage: 'Code quality' });
    expect(resolveNextAction({ kind: 'openspec_open_pr', change: 'c' })).toEqual({ type: 'stage', stage: 'Open PR', change: 'c' });
    expect(resolveNextAction({ kind: 'openspec_next_stage' })).toEqual({ type: 'stage_next' });
  });

  it('carry a scope as notes: parsed, bounded and resolved into the stage effect, and part of the key', () => {
    const parsed = parseNextAction({ kind: 'openspec_code_review', change: 'c', notes: '  Only the uncommitted changes.  ' });
    expect(parsed).toEqual({ ok: true, action: { kind: 'openspec_code_review', change: 'c', notes: 'Only the uncommitted changes.' } });
    expect(resolveNextAction(parsed.ok ? parsed.action : { kind: 'openspec_next_stage' })).toEqual({ type: 'stage', stage: 'Code review', change: 'c', notes: 'Only the uncommitted changes.' });
    expect(resolveNextAction({ kind: 'openspec_stage', stage: 'E2E Validation', notes: 'repo api' })).toEqual({ type: 'stage', stage: 'E2E Validation', notes: 'repo api' });
    expect(parseNextAction({ kind: 'openspec_stage', stage: 'E2E Validation', notes: 'x'.repeat(2001) })).toMatchObject({ ok: false });
    expect(nextActionKey({ kind: 'openspec_code_review', notes: 'a' })).not.toBe(nextActionKey({ kind: 'openspec_code_review' }));
  });
});

describe('pinNextSteps', () => {
  const pin = (label: string, action: NextStepCandidate['action'], score = 50): NextStepCandidate => ({ label, action, reason: `${label} because.`, score });
  const step = (label: string, action: NextStepItem['action'], group?: string): NextStepItem => ({ label, prompt: label, action, ...(group ? { group } : {}) });

  it('puts the top two state steps first and drops the model\'s duplicate of one', () => {
    const { steps, pinned } = pinNextSteps(
      [pin('Update change', { kind: 'openspec_update_change' }), pin('Run Code Review', { kind: 'openspec_stage', stage: 'Code Review' }), pin('Open PR', { kind: 'openspec_open_pr' })],
      [step('Update the specs', { kind: 'openspec_stage', stage: 'Update change' }), step('Run tests', { kind: 'run_check', check: 'test' }), step('Commit', { kind: 'commit_and_push' })],
    );
    expect(pinned.map((item) => item.label)).toEqual(['Update change', 'Run Code Review']);
    expect(steps.map((item) => item.label)).toEqual(['Update change', 'Run Code Review', 'Run tests', 'Commit']);
    expect(steps[0]).toMatchObject({ hint: 'Update change because.', action: { kind: 'openspec_update_change' } });
    expect(steps.length).toBeLessThanOrEqual(MAX_NEXT_STEPS);
  });

  it('keeps the options of the model\'s own question whole and pins only into the room left', () => {
    const options = [step('Use Postgres', { kind: 'send_prompt', prompt: 'pg' }, 'db'), step('Use SQLite', { kind: 'send_prompt', prompt: 'sqlite' }, 'db'), step('Use both', { kind: 'send_prompt', prompt: 'both' }, 'db')];
    const { steps } = pinNextSteps([pin('Update change', { kind: 'openspec_update_change' }), pin('Re-run Review', { kind: 'openspec_review' })], [...options, step('Other', { kind: 'run_check', check: 'lint' })]);
    expect(steps.map((item) => item.label)).toEqual(['Update change', 'Use Postgres', 'Use SQLite', 'Use both']);
    const full = pinNextSteps([pin('Update change', { kind: 'openspec_update_change' })], [...options, step('Fourth', { kind: 'send_prompt', prompt: '4' }, 'db')]);
    expect(full.pinned).toEqual([]);
    expect(full.steps).toHaveLength(4);
  });

  it('does not pin a step that repeats one of the model\'s grouped options, and passes the model\'s steps through with no pins', () => {
    const grouped = [step('Apply now', { kind: 'openspec_apply' }, 'go'), step('Wait', { kind: 'send_prompt', prompt: 'wait' }, 'go')];
    expect(pinNextSteps([pin('Start Apply', { kind: 'openspec_stage', stage: 'Apply' })], grouped).pinned).toEqual([]);
    const own = [step('A', { kind: 'run_check', check: 'lint' })];
    expect(pinNextSteps([], own).steps).toEqual(own);
  });
});
