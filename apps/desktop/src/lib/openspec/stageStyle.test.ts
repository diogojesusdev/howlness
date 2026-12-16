import { describe, expect, it } from 'vitest';
import { MERGED_CHECK_NAME, stageClass, stageIcon } from './stageStyle';

describe('the merged Code Review check and the Code review stage', () => {
  it('differ by a capital letter only, so the merged check gets its own class and icon', () => {
    expect(stageClass('Code review')).toBe('stage-code-review');
    expect(stageClass(MERGED_CHECK_NAME)).not.toBe(stageClass('Code review'));
    expect(stageIcon(MERGED_CHECK_NAME)).toBe('🔍✨');
    expect(stageIcon('Code review')).toBe('🔍');
  });
});
