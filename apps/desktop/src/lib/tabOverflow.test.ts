import { describe, expect, it } from 'vitest';
import { overflowView, readTabsExpanded, writeTabsExpanded } from './tabOverflow';

const tabs = [
  { id: 'retro' },
  { id: 'repoArtifacts', badge: 0 },
  { id: 'notes' },
  { id: 'memory', badge: 3 },
  { id: 'settings', badge: true },
];

describe('workspace tab overflow', () => {
  it('shows only the active tab while collapsed, and lights the dot for a hidden badge', () => {
    const view = overflowView(tabs, 'notes', false);
    expect(view.visible.map((tab) => tab.id)).toEqual(['notes']);
    expect(view.hidden.map((tab) => tab.id)).toEqual(['retro', 'repoArtifacts', 'memory', 'settings']);
    expect(view.dot).toBe(true);
  });

  it('keeps a badged active tab visible, so the dot follows only what is still hidden', () => {
    const view = overflowView([{ id: 'memory', badge: 3 }, { id: 'notes' }], 'memory', false);
    expect(view.visible.map((tab) => tab.id)).toEqual(['memory']);
    expect(view.dot).toBe(false);
  });

  it('shows no tab of the group when the active tab is elsewhere, and everything when expanded', () => {
    expect(overflowView(tabs, 'sessions', false).visible).toEqual([]);
    const open = overflowView(tabs, 'sessions', true);
    expect(open.visible).toHaveLength(5);
    expect(open.hidden).toEqual([]);
    expect(open.dot).toBe(false);
  });

  it('treats a bare mark as a badge and a zero count as none', () => {
    expect(overflowView([{ id: 'a', badge: true }], 'x', false).dot).toBe(true);
    expect(overflowView([{ id: 'a', badge: 0 }], 'x', false).dot).toBe(false);
  });

  it('remembers the expanded state and falls back to collapsed when storage fails', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };
    expect(readTabsExpanded(storage)).toBe(false);
    writeTabsExpanded(true, storage);
    expect(readTabsExpanded(storage)).toBe(true);
    writeTabsExpanded(false, storage);
    expect(readTabsExpanded(storage)).toBe(false);
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(readTabsExpanded(broken)).toBe(false);
    expect(() => writeTabsExpanded(true, broken)).not.toThrow();
  });
});
