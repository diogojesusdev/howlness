import { describe, expect, it } from 'vitest';
import type { ChangeSummary } from '@howlness/protocol';
import { changeLine, groupVisible, pickedChange } from './changePick';

const change = (id: string, extra: Partial<ChangeSummary> = {}): ChangeSummary => ({
  id, name: id, title: id, archived: false, archivedOn: null, path: `openspec/changes/${id}`, step: 'Propose', stepIndex: 0,
  label: 'Proposing', tasks: null, review: null, modifiedAt: null, ...extra,
});

describe('pickedChange', () => {
  const active = [change('a'), change('b')];
  const archived = [change('2026-01-01-old', { archived: true, name: 'old', archivedOn: '2026-01-01' })];

  it('keeps a pick that still exists, open or archived', () => {
    expect(pickedChange('b', active, archived)).toBe('b');
    expect(pickedChange('2026-01-01-old', active, archived)).toBe('2026-01-01-old');
  });

  it('falls back to the first open change when the pick is gone or missing', () => {
    expect(pickedChange('gone', active, archived)).toBe('a');
    expect(pickedChange(null, active, archived)).toBe('a');
  });

  it('is null when there is no change', () => {
    expect(pickedChange('x', [], [])).toBeNull();
  });
});

describe('changeLine', () => {
  it('shows an open change with its step and tasks', () => {
    expect(changeLine(change('a', { tasks: { done: 2, total: 5 } }))).toBe('a · Proposing 2/5');
  });

  it('tags an archived change', () => {
    expect(changeLine(change('2026-01-01-old', { archived: true, name: 'old', archivedOn: '2026-01-01' }))).toBe('old · archived 2026-01-01');
  });
});

describe('groupVisible', () => {
  it('shows the selected change, and any other that needs the user', () => {
    expect(groupVisible('a', 'a', false)).toBe(true);
    expect(groupVisible('b', 'a', false)).toBe(false);
    expect(groupVisible('b', 'a', true)).toBe(true);
  });

  it('hides nothing without a selection', () => {
    expect(groupVisible('b', null, false)).toBe(true);
  });
});
