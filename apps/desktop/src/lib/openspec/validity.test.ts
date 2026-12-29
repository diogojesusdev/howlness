import { describe, expect, it } from 'vitest';
import type { ValidationReport } from '@howlness/protocol';
import { validityOf } from './validity';

const item = (valid: boolean, messages: string[]) => ({ id: 'x', type: 'change', valid, issues: messages.map((message) => ({ level: 'ERROR', path: '', message })) }) as unknown as ValidationReport['items'][number];

describe('validityOf', () => {
  it('is one word when all is well and counts the problems when not', () => {
    expect(validityOf({ ok: true, error: null, items: [item(true, [])] })).toMatchObject({ ok: true, text: 'Valid' });
    const bad = validityOf({ ok: false, error: null, items: [item(false, ['Requirement has no scenario', 'Empty delta'])] });
    expect(bad).toMatchObject({ ok: false, text: '2 spec problems' });
    expect(bad!.tip).toContain('Requirement has no scenario');
  });
  it('says nothing without a report or without the CLI', () => {
    expect(validityOf(null)).toBeNull();
    expect(validityOf({ ok: false, error: 'The OpenSpec CLI was not found on PATH.', items: [] })).toBeNull();
  });
});
