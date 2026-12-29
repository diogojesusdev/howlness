import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ChangeSummary } from '@howlness/protocol';
import { changesByBranch, changeView, jiraKeyFromInput, NEW_CHANGE_PROMPT, newChangePrompt } from './changePick';

const change = (id: string, extra: Partial<ChangeSummary> = {}): ChangeSummary => ({
  id, name: id, title: id, archived: false, archivedOn: null, path: `openspec/changes/${id}`, step: 'Propose', stepIndex: 0,
  label: 'Proposing', tasks: null, review: null, modifiedAt: null, ...extra,
});

describe('changeView', () => {
  const root = [change('a'), change('b')];
  const homed = change('h', { folder: '/data/worktrees/s/openspec-h', branch: 'feat/h' });

  it('shows nothing and is loading until the overview is read', () => {
    expect(changeView('a', null, 'main')).toEqual({ id: null, kind: 'loading', ids: [], branch: 'main' });
  });

  it('derives the one open change of the branch, and never one from another branch', () => {
    expect(changeView(null, [change('a')], 'main')).toMatchObject({ id: 'a', kind: 'change', branch: 'main' });
    expect(changeView(null, [change('a'), homed], 'main')).toMatchObject({ id: 'a', kind: 'change' });
    expect(changeView(null, [homed], 'main')).toMatchObject({ id: null, kind: 'none', branch: 'main' });
  });

  it('does not choose among several open changes on the branch', () => {
    expect(changeView(null, root, 'main')).toEqual({ id: null, kind: 'several', ids: ['a', 'b'], branch: 'main' });
  });

  it('keeps a pick that is open, and reports the branch of its own checkout', () => {
    expect(changeView('b', root, 'main')).toMatchObject({ id: 'b', kind: 'change', branch: 'main' });
    expect(changeView('h', [change('a'), homed], 'main')).toMatchObject({ id: 'h', kind: 'change', branch: 'feat/h' });
  });

  it('forgets a pick that is not open (archived or gone) instead of following it', () => {
    expect(changeView('2026-01-01-old', [change('a')], 'main')).toMatchObject({ id: 'a', kind: 'change' });
    expect(changeView('gone', [], 'main')).toMatchObject({ id: null, kind: 'none' });
  });

  it('shows the newest open change when the folder is not in git', () => {
    expect(changeView(null, root, null)).toMatchObject({ id: 'a', kind: 'change', branch: null });
    expect(changeView('b', root, null)).toMatchObject({ id: 'b', kind: 'change' });
    expect(changeView(null, [], null)).toMatchObject({ id: null, kind: 'none' });
  });

  it('is the one derivation the overview columns, the header label and the rail read', () => {
    for (const file of ['ChangeGraphColumn.svelte', 'ChangeProgressColumn.svelte', 'rail.svelte.ts', '../components/ScopePage.svelte']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).toContain('progressView.view(');
    }
    expect(readFileSync(new URL('progress.svelte.ts', import.meta.url), 'utf8')).toContain('changeView(');
  });
});

describe('changesByBranch', () => {
  it('names the open changes of each branch, the folder branch for those without a checkout of their own', () => {
    const homed = change('h', { folder: '/x', branch: 'feat/h' });
    expect(changesByBranch([change('a'), homed], 'main')).toEqual({ main: ['a'], 'feat/h': ['h'] });
    expect(changesByBranch([change('a')], null)).toEqual({});
    expect(changesByBranch(null, 'main')).toEqual({});
  });
});

describe('the prompt + New change… writes', () => {
  it('asks the Workspace Master for a change and leaves the sentence to the user', () => {
    expect(NEW_CHANGE_PROMPT).toBe('Create a new OpenSpec change: ');
  });

  it('puts the Jira URL in the prompt when the change starts from a PBI', () => {
    expect(newChangePrompt('https://jira.example.com/browse/PROJ-7')).toBe(
      'Create a new OpenSpec change from this Jira PBI: https://jira.example.com/browse/PROJ-7',
    );
    expect(newChangePrompt(null)).toBe(NEW_CHANGE_PROMPT);
  });

  it('reads a Jira ID or link, including a board link', () => {
    expect(jiraKeyFromInput('proj-7')).toBe('PROJ-7');
    expect(jiraKeyFromInput(' https://jira.example.com/browse/PROJ-7 ')).toBe('PROJ-7');
    expect(jiraKeyFromInput('https://jira.example.com/jira/software/projects/PROJ/boards/1?selectedIssue=PROJ-7')).toBe('PROJ-7');
    expect(jiraKeyFromInput('not a key')).toBeNull();
    expect(jiraKeyFromInput('https://example.com/page')).toBeNull();
  });
});
