import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { groupReviewSessionsByJira, groupReviewSessionsByPull, groupReviewsByJira, jiraKeysFromText, reviewAllJiraKeys, reviewJiraKeys, reviewJiraLinks } from './reviewJira';

describe('Jira keys on a pull review', () => {
  it('reads distinct keys from the PR title and head branch, upper-cased and in order', () => {
    expect(jiraKeysFromText('PROJ-128282: planning changes')).toEqual(['PROJ-128282']);
    expect(jiraKeysFromText('Fix PROJ-1 and proj-2, then PROJ-1 again')).toEqual(['PROJ-1', 'PROJ-2']);
    expect(jiraKeysFromText('Also mentions no issue here')).toEqual([]);
    expect(reviewJiraKeys({ title: 'Planning changes', headRef: 'feature/PROJ-128282-planning' })).toEqual(['PROJ-128282']);
    expect(reviewJiraKeys({ title: 'PROJ-122: planning', headRef: 'feature/proj-122-planning' })).toEqual(['PROJ-122']);
    expect(reviewJiraKeys({ title: 'PROJ-122: planning', headRef: 'bugfix/PROJ-999-side' })).toEqual(['PROJ-122', 'PROJ-999']);
    expect(reviewJiraKeys({ title: 'Planning changes', headRef: 'feature/planning' })).toEqual([]);
    expect(reviewJiraKeys(null)).toEqual([]);
  });

  it('builds one icon link per key only when a Jira site is configured', () => {
    const review = { title: 'PROJ-128282: planning changes', headRef: 'feature/PROJ-128282-planning' };
    expect(reviewJiraLinks({ review, jiraBase: null })).toEqual([]);
    expect(reviewJiraLinks({ review, jiraBase: '  ' })).toEqual([]);
    expect(reviewJiraLinks({ review: { title: 'Planning changes', headRef: 'feature/planning' }, jiraBase: 'https://jira.example.com' })).toEqual([]);
    expect(reviewJiraLinks({ review, jiraBase: 'https://jira.example.com/' })).toEqual([
      {
        key: 'PROJ-128282', url: 'https://jira.example.com/browse/PROJ-128282',
        label: 'Open Jira issue PROJ-128282', title: 'Open PROJ-128282 on Jira in your browser',
      },
    ]);
    expect(reviewJiraLinks({ review: { title: 'PROJ-1 and PROJ-2', headRef: null }, jiraBase: 'https://jira.example.com' }).map((link) => link.key))
      .toEqual(['PROJ-1', 'PROJ-2']);
  });

  it('renders the link buttons in both review headers from that list', () => {
    const chat = readFileSync(new URL('./components/ChatView.svelte', import.meta.url), 'utf8');
    const reviews = readFileSync(new URL('./components/review/ReviewHeader.svelte', import.meta.url), 'utf8');
    expect(chat).toContain('reviewJiraLinks(');
    expect(chat).toMatch(/\{#each reviewJira as link[\s\S]*?IconButton quiet icon="jira"/);
    expect(reviews).toContain('reviewJiraLinks(');
    expect(reviews).toMatch(/\{#each jira as link[\s\S]*?IconButton bare size="sm" icon="jira"/);
  });
});

describe('grouping PR reviews and their rail sessions by Jira key', () => {
  const review = (id: string, title: string, headRef: string | null = null, jiraKeys?: string[]) => ({
    id, title, headRef, ...(jiraKeys ? { jiraKeys } : {}),
  });

  it('takes the keys from the title, the head branch and those a Jira search recorded, without duplicates', () => {
    expect(reviewAllJiraKeys(review('a', 'PROJ-1: fix'))).toEqual(['PROJ-1']);
    expect(reviewAllJiraKeys(review('a', 'Fix', 'feature/proj-2-fix'))).toEqual(['PROJ-2']);
    expect(reviewAllJiraKeys(review('a', 'Fix', null, ['PROJ-3']))).toEqual(['PROJ-3']);
    expect(reviewAllJiraKeys(review('a', 'PROJ-1: fix', 'feature/PROJ-2', ['proj-3', 'PROJ-1']))).toEqual(['PROJ-1', 'PROJ-2', 'PROJ-3']);
    expect(reviewAllJiraKeys(null)).toEqual([]);
  });

  it('groups reviews under every key they carry and keeps keyless reviews ungrouped in their order', () => {
    const list = [
      review('plain-1', 'Widgets'),
      review('a', 'PROJ-1: widgets', 'feature/PROJ-1-widgets'),
      review('body', 'Widgets', null, ['PROJ-1']),
      review('both', 'PROJ-2 and PROJ-1'),
      review('plain-2', 'More widgets', 'feature/no-key'),
    ];
    const { groups, ungrouped } = groupReviewsByJira(list);
    expect(groups.map((group) => [group.key, group.reviews.map((item) => item.id)])).toEqual([
      ['PROJ-1', ['a', 'body', 'both']],
      ['PROJ-2', ['both']],
    ]);
    expect(ungrouped.map((item) => item.id)).toEqual(['plain-1', 'plain-2']);
  });

  it('groups rail review sessions by the review they run for, leaving keyless and unknown ones ungrouped', () => {
    const reviews = [
      review('r1', 'PROJ-7: widgets'),
      review('r2', 'Widgets', null, ['PROJ-8']),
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
      ['PROJ-7', ['s1']],
      ['PROJ-8', ['s2']],
    ]);
    expect(ungrouped.map((item) => item.id)).toEqual(['s3', 's4', 's5', 's6']);
  });

  it('puts review sessions under their pull request, and keeps the ones whose pull request is gone', () => {
    const { pulls, other } = groupReviewSessionsByPull(
      [{ id: 's1', reviewId: 'a' }, { id: 's2', reviewId: 'gone' }, { id: 's3', reviewId: 'b' }, { id: 's4', reviewId: 'a' }, { id: 's5' }],
      [review('b', 'Second'), review('a', 'First')],
    );
    expect(pulls.map((pull) => [pull.review.id, pull.sessions.map((session) => session.id)])).toEqual([['a', ['s1', 's4']], ['b', ['s3']]]);
    expect(other.map((session) => session.id)).toEqual(['s2', 's5']);
  });

  it('is what both lists render from', () => {
    const page = readFileSync(new URL('./components/review/ReviewInbox.svelte', import.meta.url), 'utf8');
    const rail = readFileSync(new URL('./components/ScopeRail.svelte', import.meta.url), 'utf8');
    expect(page).toContain('groupReviewsByJira(');
    expect(page).toMatch(/groups\.groups as group[\s\S]*?group\.key[\s\S]*?row\(review\)/);
    expect(rail).toContain('groupReviewSessionsByJira(');
    expect(rail).toMatch(/hz-jira-group[\s\S]*?group\.key[\s\S]*?reviewPulls\(/);
  });
});
