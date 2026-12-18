import { beforeEach, describe, expect, it } from 'vitest';
import type { PullRequest } from '@howlness/protocol';
import { resetLearnedJira } from '../chips';
import { changeLinks } from './changeLinks';

const pr: PullRequest = {
  number: 42, title: 'Specs for auth', url: 'https://github.example/acme/specs/pull/42', draft: false, state: 'OPEN',
};

beforeEach(() => resetLearnedJira());

describe('changeLinks', () => {
  it('links the Jira issue when the change id carries a key and a Jira site is set', () => {
    expect(changeLinks({ change: 'SPRINT-123-add-thing', jiraBase: 'https://jira.example.com/', specsPr: null })).toEqual([
      { icon: 'jira', url: 'https://jira.example.com/browse/SPRINT-123', label: 'Open Jira issue SPRINT-123', title: 'Open SPRINT-123 on Jira in your browser' },
    ]);
  });

  it('leaves the Jira link out without a Jira site or without a key in the change id', () => {
    expect(changeLinks({ change: 'SPRINT-123-add-thing', jiraBase: null, specsPr: null })).toEqual([]);
    expect(changeLinks({ change: 'add-dark-mode', jiraBase: 'https://jira.example.com', specsPr: null })).toEqual([]);
  });

  it('links the specs repo pull request when there is one, drafted or not', () => {
    expect(changeLinks({ change: 'add-dark-mode', jiraBase: null, specsPr: pr })).toEqual([
      { icon: 'github', url: pr.url, label: 'Open specs pull request #42', title: '#42 Specs for auth: the specs repo\'s pull request, opened on GitHub' },
    ]);
    const draft = changeLinks({ change: 'add-dark-mode', jiraBase: null, specsPr: { ...pr, draft: true } });
    expect(draft[0]?.title).toBe('#42 Specs for auth (draft): the specs repo\'s pull request, opened on GitHub');
  });

  it('shows both icons, Jira first, when the change has both', () => {
    const links = changeLinks({ change: 'SPRINT-123-add-thing', jiraBase: 'https://jira.example.com', specsPr: pr });
    expect(links.map((link) => link.icon)).toEqual(['jira', 'github']);
    expect(links.map((link) => link.url)).toEqual(['https://jira.example.com/browse/SPRINT-123', pr.url]);
  });
});
