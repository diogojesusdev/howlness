import { describe, expect, it } from 'vitest';
import { stageSessionTitle } from './orchestration';

describe('stageSessionTitle', () => {
  it('drops the change id and the default title, keeping what the session was named', () => {
    expect(stageSessionTitle('SPRINT-127965: Rename finalisation params', 'sprint-127965', 'Apply')).toBe('Rename finalisation params');
    expect(stageSessionTitle('Apply · sprint-127965', 'sprint-127965', 'Apply')).toBe('');
    expect(stageSessionTitle('Rename params', 'sprint-127965', 'Apply')).toBe('Rename params');
  });
});
