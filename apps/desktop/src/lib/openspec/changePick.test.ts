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
