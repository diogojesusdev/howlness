import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { jiraKeysFromText, reviewJiraKeys, reviewJiraLinks } from './reviewJira';

describe('Jira keys on a pull review', () => {
  it('reads distinct keys from the PR title and head branch, upper-cased and in order', () => {
    expect(jiraKeysFromText('SPRINT-128282: planning changes')).toEqual(['SPRINT-128282']);
    expect(jiraKeysFromText('Fix SPRINT-1 and sprint-2, then SPRINT-1 again')).toEqual(['SPRINT-1', 'SPRINT-2']);
    expect(jiraKeysFromText('Also mentions no issue here')).toEqual([]);
    expect(reviewJiraKeys({ title: 'Planning changes', headRef: 'feature/SPRINT-128282-planning' })).toEqual(['SPRINT-128282']);
    expect(reviewJiraKeys({ title: 'SPRINT-122: planning', headRef: 'feature/sprint-122-planning' })).toEqual(['SPRINT-122']);
    expect(reviewJiraKeys({ title: 'SPRINT-122: planning', headRef: 'bugfix/SPRINT-999-side' })).toEqual(['SPRINT-122', 'SPRINT-999']);
    expect(reviewJiraKeys({ title: 'Planning changes', headRef: 'feature/planning' })).toEqual([]);
    expect(reviewJiraKeys(null)).toEqual([]);
  });

  it('builds one icon link per key only when a Jira site is configured', () => {
    const review = { title: 'SPRINT-128282: planning changes', headRef: 'feature/SPRINT-128282-planning' };
    expect(reviewJiraLinks({ review, jiraBase: null })).toEqual([]);
    expect(reviewJiraLinks({ review, jiraBase: '  ' })).toEqual([]);
    expect(reviewJiraLinks({ review: { title: 'Planning changes', headRef: 'feature/planning' }, jiraBase: 'https://jira.example.com' })).toEqual([]);
    expect(reviewJiraLinks({ review, jiraBase: 'https://jira.example.com/' })).toEqual([
      {
        key: 'SPRINT-128282', url: 'https://jira.example.com/browse/SPRINT-128282',
        label: 'Open Jira issue SPRINT-128282', title: 'Open SPRINT-128282 on Jira in your browser',
      },
    ]);
    expect(reviewJiraLinks({ review: { title: 'SPRINT-1 and SPRINT-2', headRef: null }, jiraBase: 'https://jira.example.com' }).map((link) => link.key))
      .toEqual(['SPRINT-1', 'SPRINT-2']);
  });

  it('renders the link buttons in both review headers from that list', () => {
    const chat = readFileSync(new URL('./components/ChatView.svelte', import.meta.url), 'utf8');
    const reviews = readFileSync(new URL('./components/ReviewsPage.svelte', import.meta.url), 'utf8');
    expect(chat).toContain('reviewJiraLinks(');
    expect(chat).toMatch(/\{#each reviewJira as link[\s\S]*?IconButton quiet icon="jira"/);
    expect(reviews).toContain('reviewJiraLinks(');
    expect(reviews).toMatch(/\{#each selectedJira as link[\s\S]*?IconButton icon="jira"/);
  });
});
