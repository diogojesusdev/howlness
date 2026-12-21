import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FALLBACK_STAGE_ICON, isJobStage, MERGED_CHECK_NAME, stageActionLabel, stageClass, stageIconName } from './stageStyle';

/** Every stage the app lists: the engine's stages and the extra or shipped ones (checks, environments, runbook, triage). */
const STAGE_NAMES = [
  'Propose', 'Review', 'Open PR', 'Apply', 'Update change', 'E2E Validation', 'Code review', 'Code quality',
  MERGED_CHECK_NAME, 'SonarQube', 'Local env', 'K8s env', 'Runbook', 'PR triage', 'Summary', 'Sync', 'Archive',
];

describe('stage icons', () => {
  it('gives every stage its own icon, distinct from all the others', () => {
    const icons = STAGE_NAMES.map((name) => stageIconName(name));
    expect(icons.every((icon) => icon !== null), `missing icon: ${STAGE_NAMES.filter((_, index) => icons[index] === null).join(', ')}`).toBe(true);
    expect(new Set(icons).size).toBe(STAGE_NAMES.length);
    // The fallback is for custom stages only: no built-in stage may share it.
    expect(icons).not.toContain(FALLBACK_STAGE_ICON);
  });

  it('covers every stage the engine defines', () => {
    const source = readFileSync(new URL('../../../../engine/src/features/openspec/stages.ts', import.meta.url), 'utf8');
    const block = source.match(/export const STAGES[\s\S]*?\n\];/)?.[0] ?? '';
    const names = [...block.matchAll(/name: '([^']+)'/g)].map((match) => match[1]!);
    expect(names.length).toBeGreaterThan(5);
    const missing = names.filter((name) => !STAGE_NAMES.includes(name));
    expect(missing, `the engine has stages with no icon: ${missing.join(', ')}`).toEqual([]);
  });

  it('falls back to one quiet glyph for a custom or unknown stage, and none without a stage', () => {
    expect(stageIconName('Security scan')).toBe(FALLBACK_STAGE_ICON);
    expect(stageIconName('')).toBeNull();
    expect(stageIconName(null)).toBeNull();
    expect(stageIconName(undefined)).toBeNull();
  });
});

describe('the merged Code Review check and the Code review stage', () => {
  it('differ by a capital letter only, so the merged check gets its own class and icon', () => {
    expect(stageClass('Code review')).toBe('stage-code-review');
    expect(stageClass(MERGED_CHECK_NAME)).not.toBe(stageClass('Code review'));
    expect(stageIconName(MERGED_CHECK_NAME)).not.toBe(stageIconName('Code review'));
  });
});

describe('the E2E Validation check stage', () => {
  it('has its own icon, class and job rule, and is listed before Code review', () => {
    expect(stageIconName('E2E Validation')).toBe('flask');
    expect(stageIconName('Local env')).toBe('laptop');
    expect(stageClass('E2E Validation')).toBe('stage-e2e-validation');
    expect(isJobStage('E2E Validation')).toBe(true);
  });
});

describe('the Summary stage as an action', () => {
  it('reads as the job it does, and keeps its short stored name in tags and settings', () => {
    expect(stageActionLabel('Summary')).toBe('Generate Human Summary');
    expect(stageClass('Summary')).toBe('stage-summary');
    expect(stageActionLabel('Code review')).toBe('Code review');
  });

  it('is drawn with the app\'s sparkles icon', () => {
    expect(stageIconName('Summary')).toBe('sparkles');
  });
});
