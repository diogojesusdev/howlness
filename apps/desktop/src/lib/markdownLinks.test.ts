import { describe, expect, it, vi } from 'vitest';

vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));
import { renderMarkdown } from './markdown';

describe('file destinations in agent replies', () => {
  it('links URLs in inline code while preserving their code appearance', () => {
    const url = 'https://ghe.example.com/settings/tokens?type=personal&sort=new';
    for (const options of [{}, { highlight: false }, { github: true }]) {
      const html = renderMarkdown(`Open \`${url}\`.`, options);
      expect(html).toContain('<a href="https://ghe.example.com/settings/tokens?type=personal&amp;sort=new" class="hl-urlcode" target="_blank" rel="noreferrer noopener"><code>https://ghe.example.com/settings/tokens?type=personal&amp;sort=new</code></a>');
    }
  });
  it('keeps fenced code, non-web schemes and inline code inside links unchanged', () => {
    expect(renderMarkdown('```\nhttps://example.com\n```')).not.toContain('<a ');
    expect(renderMarkdown('`javascript:alert(1)`')).not.toContain('<a ');
    expect(renderMarkdown('`https://`')).not.toContain('<a ');
    const html = renderMarkdown('[`https://example.com`](https://example.org)');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('<code>https://example.com</code>');
    expect(html).toContain('href="https://example.org"');
  });
  it('keeps remote source URLs intact instead of dropping their repo and revision', () => {
    const url = 'https://ghe.example.com/team/shared-actions/blob/feature/cache-fix/action.yml#L320-L323';
    for (const options of [{}, { highlight: false }, { github: true }]) {
      const html = renderMarkdown(`[shared action](${url})`, options);
      expect(html).toContain(`href="${url}"`);
      expect(html).not.toContain('data-hl=');
    }
  });
  it('links explicit local destinations without losing folders, spaces or lines', () => {
    const html = renderMarkdown('[action](file:///C:/other%20repo/action.yml#L320-L323)');
    expect(html).toContain('data-hl="howlness:file/C%3A%2Fother%20repo%2Faction.yml#L320-323"');
    expect(renderMarkdown('[action](../shared/action.yml#L7)')).toContain('data-hl="howlness:file/..%2Fshared%2Faction.yml#L7"');
    expect(renderMarkdown('[action](action.yml)')).toContain('data-hl="howlness:file/action.yml"');
  });
  it('links an inline file name only when the workspace has exactly one of it', () => {
    const resolve = (name: string) => (name === 'PromptEditor.svelte' ? 'apps/desktop/src/lib/components/PromptEditor.svelte' : null);
    const html = renderMarkdown('See `PromptEditor.svelte`, `package.json` and `src/a.ts`.', { fileNames: { key: 'scope-1', resolve } });
    expect(html.match(/hl-filecode/g)).toHaveLength(2);
    expect(html).toContain('/apps/desktop/src/lib/components/PromptEditor.svelte"');
    expect(html).toContain('<code>PromptEditor.svelte</code>');
    expect(html).toContain('<code>package.json</code>');
  });
  it('does not link a bare name without a workspace index', () => {
    expect(renderMarkdown('See `PromptEditor.svelte`.')).not.toContain('hl-filecode');
  });
  it('keeps unsafe URL schemes non-navigable', () => {
    expect(renderMarkdown('[bad](javascript:alert)')).toContain('href="#"');
    expect(renderMarkdown('[bad](javascript:alert)')).not.toContain('data-hl=');
  });

  describe('a session reference', () => {
    it('becomes a placeholder the thread mounts the composer chip into, keeping its label as the fallback text', () => {
    const html = renderMarkdown('[Sub-agent visibility](howlness:session/abc-123)');
    expect(html).toContain('class="hl-ref-session"');
    expect(html).toContain('data-session-id="abc-123"');
    expect(html).toContain('>Sub-agent visibility</span>');
    // Not a plain markdown link any more: the chip is the whole rendering of it.
    expect(html).not.toContain('data-hl="howlness:session/abc-123"');
  });

    it('leaves every other internal link as it was', () => {
      expect(renderMarkdown('[a change](howlness:change/x)')).toContain('data-hl="howlness:change/x"');
    });
  });
});
