import { describe, expect, it } from 'vitest';
import { APPROACH_STATES, approachRunTitle, severityTone, verdictTone } from './approachRun';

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
