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

  describe('a file reference that does not exist', () => {
    const lookup = (known: string[]) => ({ key: `known:${known.join(',')}`, has: (path: string) => known.includes(path) });

    it('keeps missing inline code as plain code and links the one that exists', () => {
      const html = renderMarkdown('See `docs/HOSTED-ENGINE.md` and `src/a.ts`.', { fileExists: lookup(['src/a.ts']) });
      expect(html).toContain('<code>docs/HOSTED-ENGINE.md</code>');
      expect(html).not.toContain('howlness:file/docs/HOSTED-ENGINE.md');
      expect(html).toContain('data-hl="howlness:file/src/a.ts"');
    });

    it('renders a missing markdown file link as its plain label, and keeps an existing one a link', () => {
      const missing = renderMarkdown('[docs/HOSTED-ENGINE.md](docs/HOSTED-ENGINE.md)', { fileExists: lookup([]) });
      expect(missing).not.toContain('<a ');
      expect(missing).not.toContain('data-hl');
      expect(missing).toContain('docs/HOSTED-ENGINE.md');
      const code = renderMarkdown('[`docs/HOSTED-ENGINE.md`](docs/HOSTED-ENGINE.md)', { fileExists: lookup([]) });
      expect(code).toContain('<code>docs/HOSTED-ENGINE.md</code>');
      expect(code).not.toContain('<a ');
      const exists = renderMarkdown('[the doc](docs/HOSTED-ENGINE.md)', { fileExists: lookup(['docs/HOSTED-ENGINE.md']) });
      expect(exists).toContain('data-hl="howlness:file/docs%2FHOSTED-ENGINE.md"');
    });

    it('checks explicit outside paths and howlness:file links the same way', () => {
      expect(renderMarkdown('[action](../shared/action.yml)', { fileExists: lookup([]) })).not.toContain('data-hl');
      expect(renderMarkdown('[action](../shared/action.yml)', { fileExists: lookup(['../shared/action.yml']) })).toContain('data-hl="howlness:file/..%2Fshared%2Faction.yml"');
      expect(renderMarkdown('[a](howlness:file/docs/x.md)', { fileExists: lookup([]) })).not.toContain('<a ');
    });

    it('leaves a bare name plain when its resolved file is missing', () => {
      const resolve = () => 'apps/x/PromptEditor.svelte';
      const html = renderMarkdown('See `PromptEditor.svelte`.', { fileNames: { key: 'scope-1', resolve }, fileExists: lookup([]) });
      expect(html).toContain('<code>PromptEditor.svelte</code>');
      expect(html).not.toContain('hl-filecode');
    });

    it('keeps the existence answers and the context in the render cache key', () => {
      const text = 'see [doc](docs/x.md)';
      const missing = renderMarkdown(text, { fileExists: { key: 'scope-1#0', has: () => false } });
      const linked = renderMarkdown(text, { fileExists: { key: 'scope-1#1', has: () => true } });
      expect(missing).not.toContain('data-hl');
      expect(linked).toContain('data-hl');
      // Another context with the same text does not share the answer either.
      expect(renderMarkdown(text, { fileExists: { key: 'scope-2#0', has: () => false } })).not.toContain('data-hl');
    });
  });

  it('wraps a table in its own horizontal scroller only when asked (the session history), leaving other surfaces as they were', () => {
    const table = '| Name | Value |\n| --- | --- |\n| alpha | 1 |';
    const wrapped = renderMarkdown(table, { wrapTables: true });
    expect(wrapped).toContain('<div class="md-table-wrap"><table>');
    expect(wrapped).toContain('</table></div>');
    const plain = renderMarkdown(table);
    expect(plain).toContain('<table>');
    expect(plain).not.toContain('md-table-wrap');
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

  describe('an artifact reference', () => {
    it('renders a markdown artifact link as an artifact chip with the agent label', () => {
      const label = 'Workspaces rail — 3 refined designs (tiles, ribbon, Change Master hero)';
      const html = renderMarkdown(`[${label}](howlness:artifact/art_71d299c2cbed)`);
      expect(html).toContain('class="hl-ilink hl-ref hl-ref-artifact"');
      expect(html).toContain('data-hl="howlness:artifact/art_71d299c2cbed"');
      expect(html).toContain('data-ref="artifact"');
      expect(html).toContain('data-artifact="art_71d299c2cbed"');
      expect(html).toContain(`<span class="hl-ref-label">${label}</span>`);
      expect(html).not.toContain('class="hl-ilink" data-hl');
    });

    it('labels a bare artifact link by default and keeps escaping in its label and title', () => {
      const bare = renderMarkdown('[howlness:artifact/art_x](howlness:artifact/art_x)');
      expect(bare).toContain('<span class="hl-ref-label">artifact art_x</span>');
      expect(bare).toContain('data-artifact="art_x"');
      const escaped = renderMarkdown('[A & B < C](howlness:artifact/art_y "Full <title> & more")');
      expect(escaped).toContain('data-artifact="art_y"');
      expect(escaped).toContain('data-ref-title="Full &lt;title&gt; &amp; more"');
      expect(escaped).toContain('<span class="hl-ref-label">A &amp; B &lt; C</span>');
    });

    it('leaves file, change and settings links as plain internal links', () => {
      for (const [href, expected] of [['howlness:file/src/a.ts', 'howlness:file/src%2Fa.ts'], ['howlness:change/x', 'howlness:change/x'], ['howlness:settings/app/skills', 'howlness:settings/app/skills']]) {
        const html = renderMarkdown(`[open](${href})`);
        expect(html).toContain(`data-hl="${expected}"`);
        expect(html).not.toContain('hl-ref');
      }
    });
  });
});
