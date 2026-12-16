import { beforeEach, describe, expect, it } from 'vitest';
import { linkifyText, resetLearnedJira, targetOfUrl, type ChipContext } from './chips';

const ctx: ChipContext = { change: 'sprint-123-add-thing', jiraBase: 'https://jira.example.com' };

describe('reference chips', () => {
  beforeEach(() => resetLearnedJira());

  it('turns pull request and Jira URLs into targets', () => {
    expect(targetOfUrl('https://github.com/acme/app/pull/21')).toMatchObject({ kind: 'pr', repo: 'acme/app', number: 21 });
    expect(targetOfUrl('https://jira.example.com/browse/SPRINT-7')).toMatchObject({ kind: 'jira', key: 'SPRINT-7' });
    expect(targetOfUrl('https://example.com/page')).toBeNull();
    expect(targetOfUrl('https://github.example.com/acme/app/pull/21#discussion_r123')).toBeNull();
    expect(targetOfUrl('https://github.com/acme/app/pull/21/files')).toBeNull();
  });

  it('chips bare owner/repo#n, task numbers and known Jira keys in prose', () => {
    const html = linkifyText('<p>See acme/app#21, task 10.3 and SPRINT-123.</p>', ctx);
    expect(html).toContain('hl-ref-pr');
    expect(html).toContain('hl-ref-task');
    expect(html).toContain('hl-ref-jira');
  });

  it('leaves code, links and unknown prefixes alone', () => {
    const html = linkifyText('<p><code>acme/app#21</code> UTF-8 <a href="x">task 1.1</a></p>', ctx);
    expect(html).not.toContain('hl-ref');
  });
});
