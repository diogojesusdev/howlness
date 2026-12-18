import { describe, expect, it } from 'vitest';
import { isJobStage, MERGED_CHECK_NAME, stageActionLabel, stageClass, stageIcon, stageIconName } from './stageStyle';

describe('the merged Code Review check and the Code review stage', () => {
  it('differ by a capital letter only, so the merged check gets its own class and icon', () => {
    expect(stageClass('Code review')).toBe('stage-code-review');
    expect(stageClass(MERGED_CHECK_NAME)).not.toBe(stageClass('Code review'));
    expect(stageIcon(MERGED_CHECK_NAME)).toBe('🔍✨');
    expect(stageIcon('Code review')).toBe('🔍');
  });
});

describe('the E2E Validation check stage', () => {
  it('has its own icon, class and job rule, and is listed before Code review', () => {
    expect(stageIcon('E2E Validation')).toBe('🧪');
    expect(stageIcon('Code review')).toBe('🔍');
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

  it('is drawn with the app\'s sparkles icon instead of an emoji', () => {
    expect(stageIconName('Summary')).toBe('sparkles');
    expect(stageIconName('Code review')).toBeNull();
    expect(stageIconName(null)).toBeNull();
  });
});
