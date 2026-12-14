import { describe, expect, it } from 'vitest';
import { activeTab, matches } from './resourceFilter';

describe('matches', () => {
  it('keeps everything for an empty query, and needs every word in any field, in any order and case', () => {
    expect(matches('', 'anything')).toBe(true);
    expect(matches('  ', null)).toBe(true);
    expect(matches('REVIEW code', 'code-review', 'Reviews pull requests')).toBe(true);
    expect(matches('review jira', 'code-review', 'Reviews pull requests')).toBe(false);
  });
});

describe('activeTab', () => {
  const tabs = [{ id: 'a', count: 0 }, { id: 'b', count: 3 }, { id: 'c', count: 1 }];

  it('keeps the reader\'s tab, and the first when none is picked', () => {
    expect(activeTab(tabs, 'c', false)).toBe('c');
    expect(activeTab(tabs, 'gone', false)).toBe('a');
    expect(activeTab([], 'a', true)).toBe('');
  });

  it('moves off a tab the filter emptied, to the first one that still has matches', () => {
    expect(activeTab(tabs, 'a', true)).toBe('b');
    expect(activeTab(tabs, 'c', true)).toBe('c');
    expect(activeTab([{ id: 'a', count: 0 }], 'a', true)).toBe('a');
  });
});
