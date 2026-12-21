import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ChangeSummary } from '@howlness/protocol';
import { jiraKeyFromInput, NEW_CHANGE_PROMPT, newChangePrompt, pickedChange } from './changePick';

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

  it('falls back to the first open change when the pick is gone or missing', () => {
    expect(pickedChange('gone', active, archived)).toBe('a');
    expect(pickedChange(null, active, archived)).toBe('a');
  });

  it('keeps the newest archived change when no open change is left', () => {
    const archivedNow = [
      change('2026-02-02-new', { archived: true, name: 'new', archivedOn: '2026-02-02' }),
      change('2026-01-01-old', { archived: true, name: 'old', archivedOn: '2026-01-01' }),
    ];
    expect(pickedChange(null, [], archivedNow)).toBe('2026-02-02-new');
    expect(pickedChange('gone', [], archivedNow)).toBe('2026-02-02-new');
  });

  it('follows a change archived after it was picked by name, while an open change still wins', () => {
    const moved = [change('2026-02-02-old', { archived: true, name: 'old', archivedOn: '2026-02-02' })];
    expect(pickedChange('old', [], moved)).toBe('2026-02-02-old');
    expect(pickedChange('old', active, moved)).toBe('a');
  });

  it('is the one fallback the overview columns, source control and rail read', () => {
    for (const file of ['ChangeGraphColumn.svelte', 'ChangeProgressColumn.svelte', 'rail.svelte.ts']) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).toContain('pickedChange(');
    }
    expect(readFileSync(new URL('../components/ScopePage.svelte', import.meta.url), 'utf8')).toContain('sourceChangeId(');
  });

  it('is null when there is no change', () => {
    expect(pickedChange('x', [], [])).toBeNull();
  });
});

describe('the prompt + New change… writes', () => {
  it('asks the Workspace Master for a change and leaves the sentence to the user', () => {
    expect(NEW_CHANGE_PROMPT).toBe('Create a new OpenSpec change: ');
  });

  it('puts the Jira URL in the prompt when the change starts from a PBI', () => {
    expect(newChangePrompt('https://jira.example.com/browse/SPRINT-7')).toBe(
      'Create a new OpenSpec change from this Jira PBI: https://jira.example.com/browse/SPRINT-7',
    );
    expect(newChangePrompt(null)).toBe(NEW_CHANGE_PROMPT);
  });

  it('reads a Jira ID or link, including a board link', () => {
    expect(jiraKeyFromInput('sprint-7')).toBe('SPRINT-7');
    expect(jiraKeyFromInput(' https://jira.example.com/browse/SPRINT-7 ')).toBe('SPRINT-7');
    expect(jiraKeyFromInput('https://jira.example.com/jira/software/projects/SPR/boards/1?selectedIssue=SPRINT-7')).toBe('SPRINT-7');
    expect(jiraKeyFromInput('not a key')).toBeNull();
    expect(jiraKeyFromInput('https://example.com/page')).toBeNull();
  });
});
