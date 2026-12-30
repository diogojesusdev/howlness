import { describe, expect, it } from 'vitest';
import { sourceOf, sourceTabs, unlistedCliRows } from './resourceSources';

describe('sourceTabs', () => {
  it('puts howlness first, with its edited copies, and every resource in exactly one tab', () => {
    const items = [
      { name: 'plugin-skill', origin: 'copilot', group: 'Plugin · token-core' },
      { name: 'plugin-mcp', origin: 'plugin', group: 'Plugin · pv-facilitator' },
      { name: 'plugin-named', origin: 'plugin', group: 'token-core' },
      { name: 'mine', origin: 'user' },
      { name: 'built-in', origin: 'copilot', group: 'Copilot built in' },
      { name: 'repo', origin: 'project' },
      { name: 'personal', origin: 'copilot', group: 'Personal (~/.copilot)' },
      { name: 'shipped', origin: 'builtin' },
      { name: 'shipped-edited', origin: 'user', overridesBuiltin: true },
    ];
    const tabs = sourceTabs(items, items);
    expect(tabs.map((tab) => tab.label)).toEqual(['Howlness', 'Your library', 'Workspace', 'Copilot Personal', 'Plugin · pv-facilitator', 'Plugin · token-core', 'Copilot built in']);
    expect(tabs[0]!.count).toBe(2);
    expect(sourceOf({ origin: 'plugin', group: 'plugin-name' })).toEqual({ id: 'copilot:Plugin · plugin-name', label: 'Plugin · plugin-name', rank: 4 });
    expect(sourceOf({ origin: 'plugin' })).toEqual({ id: 'copilot:Plugin', label: 'Plugin', rank: 4 });
    expect(tabs.reduce((sum, tab) => sum + tab.count, 0)).toBe(items.length);
    expect(sourceOf({ origin: 'user', howlness: true }).id).toBe('howlness');
  });
});

describe('unlistedCliRows', () => {
  it('drops a CLI row for a skill already listed from the same folder, whatever the case or separators', () => {
    const rows = [
      { name: 'shared', detail: 'C:/Users/me/.agents/skills/shared/SKILL.md' },
      { name: 'cli-only', detail: 'C:\\Users\\me\\.copilot\\skills\\cli-only' },
    ];
    expect(unlistedCliRows(rows, ['c:\\users\\me\\.agents\\skills\\shared\\SKILL.md']).map((row) => row.name)).toEqual(['cli-only']);
  });
});
