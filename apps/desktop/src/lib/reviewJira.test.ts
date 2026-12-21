import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { groupReviewSessionsByJira, groupReviewsByJira, jiraKeysFromText, reviewAllJiraKeys, reviewJiraKeys, reviewJiraLinks } from './reviewJira';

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

describe('grouping PR reviews and their rail sessions by Jira key', () => {
  const review = (id: string, title: string, headRef: string | null = null, jiraKeys?: string[]) => ({
    id, title, headRef, ...(jiraKeys ? { jiraKeys } : {}),
  });

  it('takes the keys from the title, the head branch and those a Jira search recorded, without duplicates', () => {
    expect(reviewAllJiraKeys(review('a', 'SPRINT-1: fix'))).toEqual(['SPRINT-1']);
    expect(reviewAllJiraKeys(review('a', 'Fix', 'feature/sprint-2-fix'))).toEqual(['SPRINT-2']);
    expect(reviewAllJiraKeys(review('a', 'Fix', null, ['SPRINT-3']))).toEqual(['SPRINT-3']);
    expect(reviewAllJiraKeys(review('a', 'SPRINT-1: fix', 'feature/SPRINT-2', ['sprint-3', 'SPRINT-1']))).toEqual(['SPRINT-1', 'SPRINT-2', 'SPRINT-3']);
    expect(reviewAllJiraKeys(null)).toEqual([]);
  });

  it('groups reviews under every key they carry and keeps keyless reviews ungrouped in their order', () => {
    const list = [
      review('plain-1', 'Widgets'),
      review('a', 'SPRINT-1: widgets', 'feature/SPRINT-1-widgets'),
      review('body', 'Widgets', null, ['SPRINT-1']),
      review('both', 'SPRINT-2 and SPRINT-1'),
      review('plain-2', 'More widgets', 'feature/no-key'),
    ];
    const { groups, ungrouped } = groupReviewsByJira(list);
    expect(groups.map((group) => [group.key, group.reviews.map((item) => item.id)])).toEqual([
      ['SPRINT-1', ['a', 'body', 'both']],
      ['SPRINT-2', ['both']],
    ]);
    expect(ungrouped.map((item) => item.id)).toEqual(['plain-1', 'plain-2']);
  });

  it('groups rail review sessions by the review they run for, leaving keyless and unknown ones ungrouped', () => {
    const reviews = [
      review('r1', 'SPRINT-7: widgets'),
      review('r2', 'Widgets', null, ['SPRINT-8']),
      review('r3', 'Plain', 'feature/plain'),
    ];
    const sessions = [
      { id: 's1', reviewId: 'r1' },
      { id: 's2', reviewId: 'r2' },
      { id: 's3', reviewId: 'r3' },
      { id: 's4', reviewId: null },
      { id: 's5', reviewId: 'missing' },
      { id: 's6' },
    ];
    const { groups, ungrouped } = groupReviewSessionsByJira(sessions, reviews);
    expect(groups.map((group) => [group.key, group.sessions.map((item) => item.id)])).toEqual([
      ['SPRINT-7', ['s1']],
      ['SPRINT-8', ['s2']],
    ]);
    expect(ungrouped.map((item) => item.id)).toEqual(['s3', 's4', 's5', 's6']);
  });

  it('is what both lists render from', () => {
    const page = readFileSync(new URL('./components/ReviewsPage.svelte', import.meta.url), 'utf8');
    const rail = readFileSync(new URL('./components/ScopeRail.svelte', import.meta.url), 'utf8');
    expect(page).toContain('groupReviewsByJira(');
    expect(page).toMatch(/hl-jira-group[\s\S]*?group\.key[\s\S]*?reviewCard\(review\)/);
    expect(rail).toContain('groupReviewSessionsByJira(');
    expect(rail).toMatch(/hz-jira-group[\s\S]*?group\.key[\s\S]*?sessionRow\(scopeId, session\)/);
  });
});
