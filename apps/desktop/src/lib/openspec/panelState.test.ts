import { beforeEach, describe, expect, it } from 'vitest';
import { panelCollapsedKey, readPanelCollapsed, writePanelCollapsed } from './panelState';

let data: Map<string, string>;

/** The unit environment is plain Node: a small localStorage stands in for the browser's. */
beforeEach(() => {
  data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
});

describe('the OpenSpec progress column', () => {
  it('is open on a workspace this machine has never remembered anything for', () => {
    expect(readPanelCollapsed('f-abc')).toBe(false);
  });

  it('is collapsed only when the user collapsed it here', () => {
    writePanelCollapsed('f-abc', true);
    expect(readPanelCollapsed('f-abc')).toBe(true);
    writePanelCollapsed('f-abc', false);
    expect(readPanelCollapsed('f-abc')).toBe(false);
  });

  it('keeps the preference per workspace', () => {
    writePanelCollapsed('f-collapsed', true);
    writePanelCollapsed('f-open', false);
    expect(readPanelCollapsed('f-collapsed')).toBe(true);
    expect(readPanelCollapsed('f-open')).toBe(false);
    expect(readPanelCollapsed('f-untouched')).toBe(false);
  });

  it('opens on anything but a remembered 1: a 0, an empty value or garbage', () => {
    for (const stored of ['0', '', 'true', 'yes', 'null']) {
      // A value an older build, a hand edit or another app could have left there.
      localStorage.setItem(panelCollapsedKey('f-abc'), stored);
      expect(readPanelCollapsed('f-abc')).toBe(false);
    }
  });

  it('ignores a collapse remembered under the key builds before this one used', () => {
    // The user saw the column collapsed everywhere because of a `1` here; the versioned key is a fresh start,
    // so the old value is neither read nor migrated away.
    localStorage.setItem('howlness.openspec.panel.collapsed.f-abc', '1');
    expect(readPanelCollapsed('f-abc')).toBe(false);
    expect(localStorage.getItem('howlness.openspec.panel.collapsed.f-abc')).toBe('1');
  });

  it('stays open when storage cannot be read or written', () => {
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(readPanelCollapsed('f-abc')).toBe(false);
    expect(() => writePanelCollapsed('f-abc', true)).not.toThrow();
  });
});
