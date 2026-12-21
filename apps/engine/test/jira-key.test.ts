import { describe, expect, it } from 'vitest';
import { jiraKeyFromInput } from '../src/jira-key.js';

describe('Jira key input', () => {
  it('reads a bare key or a Jira issue link, upper-cased', () => {
    expect(jiraKeyFromInput('SPRINT-128282')).toBe('SPRINT-128282');
    expect(jiraKeyFromInput(' sprint-7 ')).toBe('SPRINT-7');
    expect(jiraKeyFromInput('https://jira.example.com/browse/SPRINT-7')).toBe('SPRINT-7');
    expect(jiraKeyFromInput('https://jira.example.com/jira/software/projects/SPR/browse/sprint-7/')).toBe('SPRINT-7');
    expect(jiraKeyFromInput('jira.example.com/browse/SPRINT-7')).toBe('SPRINT-7');
  });

  it('reads the issue a board link selects', () => {
    expect(jiraKeyFromInput('https://jira.example.com/jira/software/projects/SPR/boards/1?selectedIssue=SPRINT-7')).toBe('SPRINT-7');
    expect(jiraKeyFromInput('https://jira.example.com/issues/?issueKey=sprint-8')).toBe('SPRINT-8');
  });

  it('rejects text and links that carry no Jira issue key', () => {
    expect(jiraKeyFromInput('')).toBeNull();
    expect(jiraKeyFromInput('   ')).toBeNull();
    expect(jiraKeyFromInput('not a key')).toBeNull();
    expect(jiraKeyFromInput('https://example.com/page')).toBeNull();
    expect(jiraKeyFromInput('https://jira.example.com/browse/')).toBeNull();
    expect(jiraKeyFromInput('https://jira.example.com/issues/?selectedIssue=nope')).toBeNull();
    expect(jiraKeyFromInput('SPRINT-')).toBeNull();
  });
});
