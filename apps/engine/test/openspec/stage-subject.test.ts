import { describe, expect, it } from 'vitest';
import type { OpenSpecSessionTag } from '@howlness/protocol';
import { cleanStageSubject, sessionLabel } from '../../src/sessions.js';

describe('the subject of a stage run', () => {
  it('keeps one line, collapses spaces, cuts at 80 characters and drops an empty one', () => {
    expect(cleanStageSubject('  Local Env \n  ·   planning-ui  ')).toBe('Local Env · planning-ui');
    expect(cleanStageSubject('x'.repeat(120))).toHaveLength(80);
    expect(cleanStageSubject('   ')).toBeUndefined();
    expect(cleanStageSubject(undefined)).toBeUndefined();
    expect(cleanStageSubject(42)).toBe('42');
  });

  it('names the stage run in logs and lists with its subject when it has one, and without it when an older record has none', () => {
    const tagged = (tag: OpenSpecSessionTag) => sessionLabel({ openspec: tag, title: 'ignored' });
    expect(tagged({ change: 'harden-auth', stage: 'Runbook', subject: 'Local Env · planning-ui' })).toBe('Runbook · Local Env · planning-ui · harden-auth');
    expect(tagged({ change: 'harden-auth', stage: 'Apply' })).toBe('Apply · harden-auth');
    expect(tagged({ change: 'harden-auth', stage: null })).toBe('ignored');
  });
});
