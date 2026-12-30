import { beforeEach, describe, expect, it } from 'vitest';
import {
  defaultTab,
  legacyPanelKey,
  panelKey,
  panelTabs,
  readPanelState,
  resolveTab,
  writePanelState,
} from './rightPanel';

let data: Map<string, string>;

/** The unit environment is plain Node: a small localStorage stands in for the browser's. */
beforeEach(() => {
  data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
});

describe('the tabs of the side panel', () => {
  it('are OpenSpec Overview first and the session artifacts after it, the artifacts only when this session has something for them; the progress tab is hidden', () => {
    expect(panelTabs({ openspec: true, artifacts: true, running: false })).toEqual(['graph', 'artifacts']);
    expect(panelTabs({ openspec: true, artifacts: false, running: false })).toEqual(['graph']);
    expect(panelTabs({ openspec: false, artifacts: true, running: false })).toEqual(['artifacts']);
    expect(panelTabs({ openspec: true, artifacts: true, running: true })).toEqual(['graph', 'artifacts', 'running']);
    expect(panelTabs({ openspec: true, artifacts: true, side: true, running: true })).toEqual(['graph', 'artifacts', 'side', 'running']);
    expect(panelTabs({ openspec: false, artifacts: false, side: true, running: false })).toEqual(['side']);
    expect(panelTabs({ openspec: false, artifacts: false, running: true })).toEqual(['running']);
    expect(panelTabs({ openspec: true, artifacts: true, side: true, subagents: true, running: true })).toEqual(['graph', 'artifacts', 'side', 'subagents', 'running']);
    expect(panelTabs({ openspec: false, artifacts: false, subagents: true, running: false })).toEqual(['subagents']);
    expect(panelTabs({ openspec: true, artifacts: true, cost: true, side: true, running: false })).toEqual(['graph', 'artifacts', 'cost', 'side']);
    expect(panelTabs({ openspec: false, artifacts: false, cost: true, running: false })).toEqual(['cost']);
    expect(panelTabs({ openspec: false, artifacts: false, running: false })).toEqual([]);
  });

  it('default to OpenSpec Overview in an OpenSpec workspace, to the artifacts in a folder that has them, and to nothing when there is nothing to show', () => {
    expect(defaultTab(['graph', 'openspec', 'artifacts'])).toBe('graph');
    expect(defaultTab(['graph', 'artifacts'])).toBe('graph');
    expect(defaultTab(['openspec', 'artifacts'])).toBe('openspec');
    expect(defaultTab(['openspec'])).toBe('openspec');
    expect(defaultTab(['artifacts'])).toBe('artifacts');
    expect(defaultTab([])).toBe(null);
  });

  it('show the tab the user picked here while it still exists', () => {
    expect(resolveTab(['graph', 'openspec', 'artifacts'], 'openspec')).toBe('openspec');
    expect(resolveTab(['graph', 'openspec', 'artifacts'], 'artifacts')).toBe('artifacts');
  });

  it('fall back to the default when the picked tab is gone: the artifact deleted, another workspace', () => {
    expect(resolveTab(['openspec'], 'artifacts')).toBe('openspec');
    expect(resolveTab(['artifacts'], 'openspec')).toBe('artifacts');
    expect(resolveTab(['graph', 'openspec', 'artifacts'], null)).toBe('graph');
    expect(resolveTab(['graph', 'openspec', 'artifacts'], 'missing' as never)).toBe('graph');
  });

  it('show OpenSpec Overview for a workspace whose saved tab is gone: the progress column, or All changes (ADR-0098)', () => {
    expect(resolveTab(panelTabs({ openspec: true, artifacts: false, running: false }), 'openspec')).toBe('graph');
    localStorage.setItem(panelKey('f-abc'), JSON.stringify({ open: true, tab: 'changes' }));
    expect(readPanelState('f-abc')).toEqual({ open: true, tab: null });
    expect(resolveTab(['graph', 'artifacts'], 'openspec')).toBe('graph');
  });

  it('leave no tab at all when the panel has nothing to show', () => {
    expect(panelTabs({ openspec: false, artifacts: false, running: false })).toEqual([]);
    expect(resolveTab(panelTabs({ openspec: false, artifacts: false, running: false }), 'artifacts')).toBe(null);
    expect(resolveTab(panelTabs({ openspec: false, artifacts: false, running: false }), null)).toBe(null);
  });
});

describe('the state the side panel remembers', () => {
  it('is open, on the default tab, where this machine remembers nothing', () => {
    expect(readPanelState('f-abc')).toEqual({ open: true, tab: null });
  });

  it('keeps the open state and the picked tab together, per workspace', () => {
    writePanelState('f-collapsed', { open: false, tab: 'artifacts' });
    writePanelState('f-open', { open: true, tab: 'openspec' });
    expect(readPanelState('f-collapsed')).toEqual({ open: false, tab: 'artifacts' });
    expect(readPanelState('f-open')).toEqual({ open: true, tab: 'openspec' });
    expect(readPanelState('f-untouched')).toEqual({ open: true, tab: null });
  });

  it('migrates the collapse the OpenSpec progress column remembered, so it is not forgotten', () => {
    localStorage.setItem(legacyPanelKey('f-abc'), '1');
    expect(readPanelState('f-abc')).toEqual({ open: false, tab: null });
    // Written under this key, so a later read is this one's own state even if the old key goes away.
    expect(data.get(panelKey('f-abc'))).toBe('{"open":false,"tab":null}');
    data.delete(legacyPanelKey('f-abc'));
    expect(readPanelState('f-abc')).toEqual({ open: false, tab: null });
  });

  it('migrates a remembered open state too, and leaves the old key alone', () => {
    localStorage.setItem(legacyPanelKey('f-abc'), '0');
    expect(readPanelState('f-abc')).toEqual({ open: true, tab: null });
    expect(data.get(legacyPanelKey('f-abc'))).toBe('0');
  });

  it('stays open on anything but a remembered value: a legacy value it cannot read, garbage, another shape', () => {
    for (const stored of ['', 'true', 'yes', 'null', '[]', '{']) {
      localStorage.setItem(legacyPanelKey('f-abc'), stored);
      localStorage.setItem(panelKey('f-abc'), stored);
      expect(readPanelState('f-abc')).toEqual({ open: true, tab: null });
    }
  });

  it('drops a tab it does not know', () => {
    localStorage.setItem(panelKey('f-abc'), JSON.stringify({ open: false, tab: 'retro' }));
    expect(readPanelState('f-abc')).toEqual({ open: false, tab: null });
  });

  it('stays open when storage cannot be read or written', () => {
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(readPanelState('f-abc')).toEqual({ open: true, tab: null });
    expect(() => writePanelState('f-abc', { open: false, tab: 'artifacts' })).not.toThrow();
  });
});
