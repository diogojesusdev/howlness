import { describe, expect, it } from 'vitest';
import { jiraKeyFromInput } from '../src/jira-key.js';

describe('Jira key input', () => {
  it('reads a bare key or a Jira issue link, upper-cased', () => {
    expect(jiraKeyFromInput('PROJ-128282')).toBe('PROJ-128282');
    expect(jiraKeyFromInput(' proj-7 ')).toBe('PROJ-7');
    expect(jiraKeyFromInput('https://jira.example.com/browse/PROJ-7')).toBe('PROJ-7');
    expect(jiraKeyFromInput('https://jira.example.com/jira/software/projects/PROJ/browse/proj-7/')).toBe('PROJ-7');
    expect(jiraKeyFromInput('jira.example.com/browse/PROJ-7')).toBe('PROJ-7');
  });

  it('reads the issue a board link selects', () => {
    expect(jiraKeyFromInput('https://jira.example.com/jira/software/projects/PROJ/boards/1?selectedIssue=PROJ-7')).toBe('PROJ-7');
    expect(jiraKeyFromInput('https://jira.example.com/issues/?issueKey=proj-8')).toBe('PROJ-8');
  });

  it('rejects text and links that carry no Jira issue key', () => {
    expect(jiraKeyFromInput('')).toBeNull();
    expect(jiraKeyFromInput('   ')).toBeNull();
    expect(jiraKeyFromInput('not a key')).toBeNull();
    expect(jiraKeyFromInput('https://example.com/page')).toBeNull();
    expect(jiraKeyFromInput('https://jira.example.com/browse/')).toBeNull();
    expect(jiraKeyFromInput('https://jira.example.com/issues/?selectedIssue=nope')).toBeNull();
    expect(jiraKeyFromInput('PROJ-')).toBeNull();
  });
});
