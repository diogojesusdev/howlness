import { describe, expect, it } from 'vitest';
import { countByTab, emptyTabLine, openTab, tabOfOrigin } from './pickerTabs';

const counts = (over: Partial<Record<'workspace' | 'howlness' | 'installed', number>> = {}) => ({ workspace: 0, howlness: 0, installed: 0, ...over });

describe('tabOfOrigin', () => {
  it('splits the four origins over three tabs', () => {
    expect(tabOfOrigin('project')).toBe('workspace');
    expect(tabOfOrigin('builtin')).toBe('howlness');
    expect(tabOfOrigin('user')).toBe('installed');
    expect(tabOfOrigin('copilot')).toBe('installed');
  });

  it('counts an entry without an origin as installed', () => {
    expect(tabOfOrigin(undefined)).toBe('installed');
    expect(tabOfOrigin(null)).toBe('installed');
  });
});

describe('countByTab', () => {
  it('counts project, howlness and everything else apart', () => {
    expect(countByTab([
      { origin: 'project' }, { origin: 'project' },
      { origin: 'builtin' },
      { origin: 'user' }, { origin: 'copilot' }, {},
    ])).toEqual(counts({ workspace: 2, howlness: 1, installed: 3 }));
  });

  it('counts nothing when there is nothing', () => {
    expect(countByTab([])).toEqual(counts());
  });
});

describe('openTab', () => {
  const all = counts({ workspace: 2, howlness: 4, installed: 9 });

  it('opens on the origin of the current selection', () => {
    expect(openTab(all, 'builtin')).toBe('howlness');
    expect(openTab(all, 'copilot')).toBe('installed');
  });

  it('opens on the remembered tab when it has entries', () => {
    expect(openTab(all, undefined, 'installed')).toBe('installed');
  });

  it('prefers the selection over the remembered tab', () => {
    expect(openTab(all, 'user', 'workspace')).toBe('installed');
  });

  it('skips an empty remembered tab', () => {
    expect(openTab(counts({ workspace: 1 }), undefined, 'installed')).toBe('workspace');
  });

  it('falls back to the first tab with entries, in Workspace / howlness / Installed order', () => {
    expect(openTab(counts({ howlness: 3, installed: 5 }))).toBe('howlness');
    expect(openTab(counts({ installed: 5 }))).toBe('installed');
  });

  it('opens on Workspace when every tab is empty', () => {
    expect(openTab(counts())).toBe('workspace');
  });
});

describe('emptyTabLine', () => {
  it('names the source a tab would have', () => {
    expect(emptyTabLine('skills', 'workspace')).toBe('No skills from this workspace');
    expect(emptyTabLine('skills', 'howlness')).toBe('No howlness skills');
    expect(emptyTabLine('agents', 'installed')).toBe('Nothing installed yet');
  });
});
