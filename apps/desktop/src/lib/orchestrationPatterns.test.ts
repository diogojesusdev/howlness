import { describe, expect, it } from 'vitest';
import { COORDINATION_TAX, ORCHESTRATION_PATTERNS, ORCHESTRATION_PATTERN_IDS, orchestrationPattern, orchestrationPatternExplanation } from '@howlness/protocol';

const IDS = [
  'builder-verifier',
  'parallel-lanes',
  'best-of-n',
  'council-of-models',
  'specialist-reviewers',
  'verbatim-instructions',
  'super-team-loop',
];

describe('orchestration pattern catalog', () => {
  it('lists the seven patterns, each with a unique kebab-case id', () => {
    expect(ORCHESTRATION_PATTERNS.map((pattern) => pattern.id)).toEqual(IDS);
    expect(ORCHESTRATION_PATTERN_IDS).toEqual(IDS);
    expect(new Set(ORCHESTRATION_PATTERN_IDS).size).toBe(7);
    for (const id of IDS) expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
  });

  it('gives every pattern a non-empty title, what, fits, avoid and how', () => {
    for (const pattern of ORCHESTRATION_PATTERNS) {
      expect(pattern.title.trim().length, `${pattern.id}.title`).toBeGreaterThan(0);
      for (const field of ['what', 'fits', 'avoid', 'how'] as const) {
        expect(pattern[field].trim().length, `${pattern.id}.${field}`).toBeGreaterThan(10);
      }
    }
  });

  it('looks a pattern up by id, trimmed and case-insensitive, and returns null for a missing or unknown one', () => {
    expect(orchestrationPattern(' Best-Of-N ')?.id).toBe('best-of-n');
    expect(orchestrationPattern('council-of-models')?.title).toBe('Council of models');
    expect(orchestrationPattern('not-a-pattern')).toBeNull();
    expect(orchestrationPattern('')).toBeNull();
    expect(orchestrationPattern(undefined)).toBeNull();
  });

  it('builds the deterministic explanation from the catalog fields and states the coordination tax', () => {
    const pattern = orchestrationPattern('builder-verifier')!;
    const explanation = orchestrationPatternExplanation(pattern);
    expect(explanation).toContain(pattern.what);
    expect(explanation).toContain(`When it fits: ${pattern.fits}`);
    expect(explanation).toContain(`When not to use / cost: ${pattern.avoid}`);
    expect(explanation).toContain(`How to run it: ${pattern.how}`);
    expect(COORDINATION_TAX).toMatch(/single thread/i);
    expect(COORDINATION_TAX).toMatch(/independent parts scale/i);
    expect(COORDINATION_TAX).toMatch(/on your own judgement/i);
    expect(COORDINATION_TAX).toMatch(/ask the user only when/i);
    expect(COORDINATION_TAX).not.toMatch(/without the user's yes/i);
  });
});
