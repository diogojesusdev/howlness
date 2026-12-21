import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { changeGitPath, scopeGitPath } from './sourceControl';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('fetching the remote for the Source control reads', () => {
  it('builds the plain polled paths and their fresh (?fresh=1) variants', () => {
    expect(scopeGitPath('f-1')).toBe('/api/scopes/f-1/git');
    expect(scopeGitPath('f-1', true)).toBe('/api/scopes/f-1/git?fresh=1');
    expect(changeGitPath('f-1', 'proj-42')).toBe('/api/scopes/f-1/openspec/changes/proj-42/git');
    expect(changeGitPath('f-1', 'proj-42', true)).toBe('/api/scopes/f-1/openspec/changes/proj-42/git?fresh=1');
  });

  it('sends the fresh flag from Refresh and when the Source control view opens, and polls plain paths', () => {
    const page = read('./components/ScopePage.svelte');
    // Polling keeps the plain reads; a fresh load asks the engine to fetch origin first.
    expect(page).toContain('const data = fresh\n      ? await api.get<{ repos: ScopeGitRepo[] }>(scopeGitPath(id, true))\n      : await api.cachedGet<{ repos: ScopeGitRepo[] }>(polled, 10_000);');
    expect(page).toContain('? await api.get<{ columns: ChangeGitColumn[] }>(changeGitPath(id, change, true))');
    expect(page).toContain("await Promise.all([loadGit(true), id && change && loadChangeGit(id, change, () => id === scopeKey && change === sourceChange, true)]);");
    expect(page).toContain("if (tab !== 'source') {");
    expect(page).toContain('void refreshSource();');
    // The Refresh button in the bar is the one that calls onRefresh (refreshSource).
    expect(read('./components/SourceControl.svelte')).toMatch(/onclick=\{refresh\}/);
    expect(page).toContain('onRefresh: refreshSource');
  });
});
