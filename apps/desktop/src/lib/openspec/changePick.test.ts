import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ChangeSummary } from '@howlness/protocol';
import { changeView, jiraKeyFromInput, NEW_CHANGE_PROMPT, newChangePrompt, pickedChange } from './changePick';

const change = (id: string, extra: Partial<ChangeSummary> = {}): ChangeSummary => ({
  id, name: id, title: id, archived: false, archivedOn: null, path: `openspec/changes/${id}`, step: 'Propose', stepIndex: 0,
  label: 'Proposing', tasks: null, review: null, modifiedAt: null, ...extra,
});

describe('pickedChange', () => {
  const active = [change('a'), change('b')];
  const archived = [change('2026-01-01-old', { archived: true, name: 'old', archivedOn: '2026-01-01' })];

  it('keeps a pick that still exists, open or archived', () => {
    expect(pickedChange('b', active, archived)).toBe('b');
    expect(pickedChange('2026-01-01-old', active, archived)).toBe('2026-01-01-old');
  });

  it('falls back to the first open change only when no change was ever picked', () => {
    expect(pickedChange(null, active, archived)).toBe('a');
    expect(pickedChange(null, [], [])).toBeNull();
  });

  it('keeps a saved pick whose change is not listed (it lives on another branch) instead of showing another one', () => {
    expect(pickedChange('gone', active, archived)).toBe('gone');
    expect(pickedChange('gone', [], archived)).toBe('gone');
    expect(pickedChange('gone', [], [])).toBe('gone');
  });

  it('keeps the newest archived change when no open change is left and nothing was picked', () => {
    const archivedNow = [
      change('2026-02-02-new', { archived: true, name: 'new', archivedOn: '2026-02-02' }),
      change('2026-01-01-old', { archived: true, name: 'old', archivedOn: '2026-01-01' }),
    ];
    expect(pickedChange(null, [], archivedNow)).toBe('2026-02-02-new');
  });

  it('follows a change archived after it was picked by name, while an open change still wins', () => {
    const moved = [change('2026-02-02-old', { archived: true, name: 'old', archivedOn: '2026-02-02' })];
    expect(pickedChange('old', [], moved)).toBe('2026-02-02-old');
    expect(pickedChange('old', active, moved)).toBe('a');
  });

  it('is the one fallback the overview columns, source control and rail read', () => {
    for (const file of ['ChangeGraphColumn.svelte', 'ChangeProgressColumn.svelte', 'rail.svelte.ts']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).toContain('changeView(');
    }
    expect(readFileSync(new URL('../components/ScopePage.svelte', import.meta.url), 'utf8')).toContain('sourceChangeId(');
  });
});

describe('changeView', () => {
  const active = [change('a')];

  it('waits for a saved pick that is not listed, and shows nothing else meanwhile', () => {
    expect(changeView('gone', active, [])).toEqual({ id: null, waiting: 'gone' });
    expect(changeView('gone', [], [])).toEqual({ id: null, waiting: 'gone' });
  });

  it('shows the change when it is listed, and does not wait before the overview is read', () => {
    expect(changeView('a', active, [])).toEqual({ id: 'a', waiting: null });
    expect(changeView(null, active, [])).toEqual({ id: 'a', waiting: null });
    expect(changeView(null, [], [])).toEqual({ id: null, waiting: null });
    expect(changeView('gone', null, [])).toEqual({ id: null, waiting: null });
  });

  it('does not wait for a pick that was archived (it follows the archived folder)', () => {
    const moved = [change('2026-02-02-old', { archived: true, name: 'old', archivedOn: '2026-02-02' })];
    expect(changeView('old', [], moved)).toEqual({ id: '2026-02-02-old', waiting: null });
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
