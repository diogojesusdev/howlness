import { describe, expect, it } from 'vitest';
import { SHORTCUTS, globalAction } from './shortcuts';

const press = (key: string, more: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...more });
const page = { typing: false, shell: false };

describe('the global shortcuts', () => {
  it('searches and switches views, while typing too', () => {
    expect(globalAction(press('p', { ctrlKey: true }), { typing: true, shell: false })).toEqual({ do: 'search' });
    expect(globalAction(press('3', { ctrlKey: true }), page)).toEqual({ do: 'view', index: 2 });
  });
  it('leaves the question mark to whoever is writing, and the shell its own keys', () => {
    expect(globalAction(press('?', { shiftKey: true }), page)).toEqual({ do: 'shortcuts' });
    expect(globalAction(press('?', { shiftKey: true }), { typing: true, shell: false })).toBeNull();
    expect(globalAction(press('p', { ctrlKey: true }), { typing: true, shell: true })).toBeNull();
  });
  it('does not take a plain letter or a browser shortcut', () => {
    expect(globalAction(press('p'), page)).toBeNull();
    expect(globalAction(press('p', { ctrlKey: true, shiftKey: true }), page)).toBeNull();
    expect(globalAction(press('9', { ctrlKey: true }), page)).toBeNull();
  });
  it('no longer answers to the old search and calm view keys', () => {
    expect(globalAction(press('k', { ctrlKey: true }), page)).toBeNull();
    expect(globalAction(press('\\', { ctrlKey: true }), page)).toBeNull();
  });
  it('lists each shortcut once', () => {
    const keys = SHORTCUTS.flatMap((group) => group.items.map((entry) => entry.keys));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
