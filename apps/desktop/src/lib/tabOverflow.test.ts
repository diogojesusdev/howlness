import { describe, expect, it } from 'vitest';
import { overflowView } from './tabOverflow';

const tabs = [{ id: 'retro' }, { id: 'notes' }, { id: 'memory', badge: 3 }, { id: 'settings', badge: true }];

describe('the More menu of the workspace views', () => {
  it('shows the open one as a tab too, and lights the dot for a badge still in the menu', () => {
    const view = overflowView(tabs, 'notes');
    expect(view.visible.map((tab) => tab.id)).toEqual(['notes']);
    expect(view.hidden.map((tab) => tab.id)).toEqual(['retro', 'memory', 'settings']);
    expect(view.dot).toBe(true);
  });

  it('leaves the dot off when the only badge is on the open view', () => {
    expect(overflowView([{ id: 'memory', badge: 3 }, { id: 'notes' }], 'memory').dot).toBe(false);
  });

  it('shows none of them while a named view is open', () => {
    expect(overflowView(tabs, 'sessions').visible).toEqual([]);
  });

  it('treats a bare mark as a badge and a zero count as none', () => {
    expect(overflowView([{ id: 'a', badge: true }], 'x').dot).toBe(true);
    expect(overflowView([{ id: 'a', badge: 0 }], 'x').dot).toBe(false);
  });
});
