import { beforeEach, describe, expect, it } from 'vitest';
import { chipHref, chipHtml, defaultLabel, isChipTarget, linkifyText, NO_CHIPS, resetLearnedJira, targetOfUrl, type ChipContext } from './chips';

const ctx: ChipContext = { change: 'proj-123-add-thing', jiraBase: 'https://jira.example.com' };

describe('reference chips', () => {
  beforeEach(() => resetLearnedJira());

  it('turns pull request and Jira URLs into targets', () => {
    expect(targetOfUrl('https://github.com/acme/app/pull/21')).toMatchObject({ kind: 'pr', repo: 'acme/app', number: 21 });
    expect(targetOfUrl('https://jira.example.com/browse/PROJ-7')).toMatchObject({ kind: 'jira', key: 'PROJ-7' });
    expect(targetOfUrl('https://example.com/page')).toBeNull();
    expect(targetOfUrl('https://github.example.com/acme/app/pull/21#discussion_r123')).toBeNull();
    expect(targetOfUrl('https://github.com/acme/app/pull/21/files')).toBeNull();
  });

  it('chips bare owner/repo#n, task numbers and known Jira keys in prose', () => {
    const html = linkifyText('<p>See acme/app#21, task 10.3 and PROJ-123.</p>', ctx);
    expect(html).toContain('hl-ref-pr');
    expect(html).toContain('hl-ref-task');
    expect(html).toContain('hl-ref-jira');
  });

  it('leaves code, links and unknown prefixes alone', () => {
    const html = linkifyText('<p><code>acme/app#21</code> UTF-8 <a href="x">task 1.1</a></p>', ctx);
    expect(html).not.toContain('hl-ref');
  });

  it('renders an artifact reference as its own chip with the artifact id in the link and data', () => {
    const target = { kind: 'artifact' as const, id: 'art_71d299c2cbed' };
    expect(isChipTarget(target)).toBe(true);
    expect(chipHref(target)).toBe('howlness:artifact/art_71d299c2cbed');
    expect(defaultLabel(target, ctx)).toBe('artifact art_71d299c2cbed');
    const html = chipHtml(target, 'Workspaces rail — 3 refined designs', ctx);
    expect(html).toContain('class="hl-ilink hl-ref hl-ref-artifact"');
    expect(html).toContain('data-hl="howlness:artifact/art_71d299c2cbed"');
    expect(html).toContain('data-ref="artifact"');
    expect(html).toContain('data-artifact="art_71d299c2cbed"');
    expect(html).toContain('<span class="hl-ref-label">Workspaces rail — 3 refined designs</span>');
    // Attributes are escaped even when an id carries characters that would break out of them.
    const unsafe = chipHtml({ kind: 'artifact', id: 'art_2" data-x="1&<' }, 'Title', NO_CHIPS);
    expect(unsafe).toContain('data-artifact="art_2&quot; data-x=&quot;1&amp;&lt;"');
    expect(unsafe).toContain('data-hl="howlness:artifact/art_2&quot; data-x=&quot;1&amp;&lt;"');
  });
});
