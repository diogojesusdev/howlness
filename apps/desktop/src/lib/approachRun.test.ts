import { describe, expect, it } from 'vitest';
import { APPROACH_STATES, approachRunTitle, evalExcerpt, evalLabel, evalTone, guardLabel, isWorktreePattern, severityTone, verdictTone } from './approachRun';

describe('approach run card helpers', () => {
  it('titles a run from the catalog and falls back to the id', () => {
    expect(approachRunTitle('builder-verifier')).toBe('Builder and verifier');
    expect(approachRunTitle('council-of-models')).toBe('Council of models');
    expect(approachRunTitle('specialist-reviewers')).toBe('Specialist reviewers');
    expect(approachRunTitle('made-up')).toBe('made-up');
  });

  it('gives each run state a label and a chip tone', () => {
    expect(APPROACH_STATES.running).toEqual({ text: 'Running', tone: 'info' });
    expect(APPROACH_STATES.done.tone).toBe('ok');
    expect(APPROACH_STATES.failed.tone).toBe('err');
    expect(APPROACH_STATES.stopped.tone).toBe('warn');
    expect(APPROACH_STATES.interrupted.tone).toBe('warn');
    expect(APPROACH_STATES.attention).toEqual({ text: 'Needs attention', tone: 'warn' });
  });

  it('names the worktree-backed patterns and labels eval and guard outcomes', () => {
    expect(isWorktreePattern('best-of-n')).toBe(true);
    expect(isWorktreePattern('parallel-lanes')).toBe(true);
    expect(isWorktreePattern('builder-verifier')).toBe(false);
    expect(evalTone('passed')).toBe('ok');
    expect(evalTone('failed')).toBe('err');
    expect(evalTone('timeout')).toBe('warn');
    expect(evalTone('error')).toBe('err');
    expect(evalTone('stopped')).toBe('warn');
    expect(evalLabel('passed')).toBe('Eval passed');
    expect(evalLabel('timeout')).toBe('Eval timed out');
    expect(guardLabel('tie')).toContain('Tie');
    expect(guardLabel('conflict')).toBe('Lane conflict');
    expect(guardLabel('base-changed')).toContain('Base changed');
    expect(guardLabel('made-up')).toBe('made-up');
    expect(evalExcerpt({ command: 'x', status: 'failed', durationMs: 1, output: 'line one\nline two' })).toBe('line one line two');
    expect(evalExcerpt({ command: 'x', status: 'passed', durationMs: 1, output: 'a'.repeat(200) }, 40)).toHaveLength(40);
    expect(evalExcerpt(undefined)).toBe('');
  });

  it('tones a verdict and a finding severity', () => {
    expect(verdictTone('APPROVE')).toBe('ok');
    expect(verdictTone('APPROVE_WITH_CHANGES')).toBe('warn');
    expect(verdictTone('REVISE')).toBe('err');
    expect(verdictTone('UNKNOWN')).toBe('');
    expect(severityTone('high')).toBe('err');
    expect(severityTone('medium')).toBe('warn');
    expect(severityTone('low')).toBe('info');
    expect(severityTone('unknown')).toBe('');
  });
});
