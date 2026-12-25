import type { ScopeCapabilities } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { APP_SETTINGS, RESOURCE_SECTIONS, changedIn, toAppSection, toWorkspaceSection, workspaceSettings } from './settingsNav';

const ids = (groups: Array<{ items: Array<{ id: string }> }>) => groups.flatMap((group) => group.items.map((item) => item.id));

describe('the settings sections', () => {
  it('names what sessions can use the same way on both levels', () => {
    const shared = RESOURCE_SECTIONS.map((item) => item.id);
    expect(ids(APP_SETTINGS)).toEqual(expect.arrayContaining(shared));
    expect(ids(workspaceSettings(false)).slice(0, shared.length)).toEqual(shared);
    expect(ids(workspaceSettings(true))).toContain('stages');
    expect(ids(workspaceSettings(false))).not.toContain('stages');
  });
  it('keeps the section when the scope changes, and lands on a real one otherwise', () => {
    for (const { id } of RESOURCE_SECTIONS) {
      expect(toWorkspaceSection(id, false)).toBe(id);
      expect(toAppSection(id)).toBe(id);
    }
    expect(toWorkspaceSection('openspec', true)).toBe('stages');
    expect(ids(workspaceSettings(false))).toContain(toWorkspaceSection('openspec', false));
    expect(ids(APP_SETTINGS)).toContain(toAppSection('secrets'));
  });
  it('connects the shared server from app Settings, not as a top-level destination', () => {
    const headless = APP_SETTINGS.flatMap((group) => group.items).find((item) => item.id === 'headless');
    expect(headless?.label).toBe('Shared server');
    expect(headless?.icon).toBe('plug');
  });
  it('counts what a workspace changed for itself', () => {
    const caps = { skills: [{ id: 'a', override: 'on', origin: 'user', kind: 'skill' }, { id: 'b', origin: 'user', kind: 'skill' }], agents: [], mcp: [], hooks: [], cli: [{ id: 'gh', overrideMode: 'off' }] } as unknown as ScopeCapabilities;
    expect(changedIn(caps, 'skills', false)).toBe(1);
    expect(changedIn(caps, 'cli', false)).toBe(1);
    expect(changedIn(caps, 'permissions', false)).toBe(0);
    expect(changedIn(null, 'skills', false)).toBe(0);
  });
});
