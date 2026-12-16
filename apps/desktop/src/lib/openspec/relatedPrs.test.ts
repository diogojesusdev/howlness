import { describe, expect, it } from 'vitest';
import type { RelatedPrState } from '@howlness/protocol';
import { mergeRelatedPrs, parsePrNumber, relatedChips } from './relatedPrs';

const pr = (patch: Partial<RelatedPrState> = {}): RelatedPrState => ({
  host: 'github.com', repo: 'acme/lib', number: 7, title: 'Add the pricing client', url: 'https://github.com/acme/lib/pull/7',
  state: 'OPEN', draft: false, base: 'main', approvals: 1, requiredApprovals: 2, approval: { tone: 'info', text: 'Approved 1/2' },
  behindBy: 0, readAt: '2026-01-01T00:00:00.000Z', error: null, ...patch,
});

describe('relatedChips', () => {
  it('shows approvals and how far an open PR is behind its base', () => {
    expect(relatedChips(pr({ behindBy: 3 })).map((chip) => [chip.id, chip.text, chip.tone])).toEqual([['approval', 'Approved 1/2', 'info'], ['behind', '3 behind', 'warn']]);
    expect(relatedChips(pr()).find((chip) => chip.id === 'behind')).toMatchObject({ text: 'Up to date' });
    expect(relatedChips(pr({ behindBy: null, approval: null })).map((chip) => chip.id)).toEqual([]);
    expect(relatedChips(pr({ draft: true, approval: { tone: 'bad', text: 'Approvals 0/2' } })).map((chip) => [chip.id, chip.tone])).toEqual([['draft', ''], ['approval', 'err'], ['behind', '']]);
  });

  it('says only merged or closed once the PR is done, and nothing for a row that could not be read', () => {
    expect(relatedChips(pr({ state: 'MERGED' })).map((chip) => chip.text)).toEqual(['Merged']);
    expect(relatedChips(pr({ state: 'CLOSED' })).map((chip) => chip.text)).toEqual(['Closed']);
    expect(relatedChips(pr({ state: null, error: 'boom' }))).toEqual([]);
  });
});

describe('mergeRelatedPrs', () => {
  it('keeps what was last known about a row whose new read failed, with the new error', () => {
    const merged = mergeRelatedPrs([pr({ behindBy: 2 })], [pr({ state: null, title: null, approval: null, behindBy: null, error: 'rate limited' })]);
    expect(merged[0]).toMatchObject({ title: 'Add the pricing client', state: 'OPEN', behindBy: 2, error: 'rate limited' });
  });

  it('takes a good read as it is, keeps a first failed read, and follows the new list', () => {
    const fresh = pr({ behindBy: 0 });
    expect(mergeRelatedPrs([pr({ behindBy: 2 })], [fresh])).toEqual([fresh]);
    const failed = pr({ state: null, title: null, error: 'boom' });
    expect(mergeRelatedPrs(null, [failed])).toEqual([failed]);
    expect(mergeRelatedPrs([pr({ number: 7 })], [pr({ number: 8, state: null, error: 'x' })])[0]).toMatchObject({ number: 8, error: 'x', state: null });
  });
});

describe('parsePrNumber', () => {
  it('reads a number, #number and a pull request link', () => {
    expect(parsePrNumber('12')).toBe(12);
    expect(parsePrNumber(' #12 ')).toBe(12);
    expect(parsePrNumber('https://github.com/acme/lib/pull/12/files')).toBe(12);
    expect(parsePrNumber('')).toBeNull();
    expect(parsePrNumber('0')).toBeNull();
    expect(parsePrNumber('twelve')).toBeNull();
  });
});
