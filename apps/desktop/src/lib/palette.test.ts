import { describe, expect, it } from 'vitest';
import { goalMark, searchPalette, trackerSearchWords, type PaletteItem } from './palette';

const item = (group: PaletteItem['group'], label: string, more: Partial<PaletteItem> = {}): PaletteItem => ({ id: `${group}:${label}`, group, label, icon: 'search', run: () => {}, ...more });
const labels = (items: PaletteItem[]) => items.map((entry) => entry.label);

describe('the search', () => {
  const items = [
    item('Do', 'New session'), item('Sessions', 'Harden the session cookie', { detail: 'api' }), item('Sessions', 'Fix login'),
    item('Settings', 'Permissions', { words: 'approve allow ask' }),
  ];
  it('finds by every typed word, in the label, the detail or the extra words', () => {
    expect(labels(searchPalette(items, 'cookie api'))).toEqual(['Harden the session cookie']);
    expect(labels(searchPalette(items, 'allow'))).toEqual(['Permissions']);
    expect(searchPalette(items, 'nothing here')).toEqual([]);
  });
  it('puts the group whose label starts with the text first', () => {
    expect(labels(searchPalette(items, 'fix'))).toEqual(['Fix login']);
    expect(labels(searchPalette([...items, item('Settings', 'Session defaults')], 'session'))[0]).toBe('Session defaults');
  });
  it('keeps every group on screen by limiting each', () => {
    const many = Array.from({ length: 20 }, (_, index) => item('Sessions', `Session ${index}`));
    expect(searchPalette([...many, item('Workspaces', 'Session store')], 'session', 5)).toHaveLength(6);
  });
});

describe('the Sessions Tracker block', () => {
  it('marks a goal by its strongest session state', () => {
    expect(goalMark(['done', 'running'])).toBe('running');
    expect(goalMark(['running', 'failed', 'needs'])).toBe('needs');
    expect(goalMark(['done'])).toBe('done');
    expect(goalMark([])).toBe('');
  });
  it('adds goal and subgroup labels as search words for their sessions', () => {
    const words = trackerSearchWords([{
      id: 'g1', label: 'Updating specs PR on vehicle planning',
      subgroups: [{ label: 'Apply', sessionIds: ['b'] }], sessionIds: ['a', 'b'],
    }]);
    expect(words.get('a')).toBe('Updating specs PR on vehicle planning Apply');
    expect(words.get('b')).toContain('vehicle planning');
    expect(words.has('c')).toBe(false);
  });
});
