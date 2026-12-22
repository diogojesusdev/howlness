import { beforeEach, describe, expect, it, vi } from 'vitest';

const sanitize = vi.hoisted(() => vi.fn((html: string, _config?: unknown) => html));
vi.mock('dompurify', () => ({ default: { sanitize } }));
import { renderMarkdown } from './markdown';

const esc = (text: string) => text.replace(/&/g, '&amp;');

describe('links in agent replies', () => {
  beforeEach(() => sanitize.mockClear());

  it('marks an external markdown link and puts its full target in data-tip', () => {
    const url = 'https://shop.example.com/3m-2080?size=30x152&finish=matte';
    const html = renderMarkdown(`Look at [3M 2080 matte black](${url}) before ordering.`, { agentLinks: true });
    expect(html).toContain(`<a href="${esc(url)}" target="_blank" rel="noreferrer noopener" class="hl-alink" data-tip="${esc(url)}">3M 2080 matte black</a>`);
  });

  it('marks links in the streaming render too', () => {
    const url = 'https://shop.example.com/m230?finish=grey';
    const html = renderMarkdown(`Try [M230 matte grey](${url}).`, { agentLinks: true, highlight: false });
    expect(html).toContain(`class="hl-alink" data-tip="${url}"`);
    expect(html).toContain('>M230 matte grey</a>');
  });

  it('marks links in a list item and a mailto link', () => {
    const html = renderMarkdown('- [BR120 brushed aluminium](https://shop.example.com/br120)\n- [write to us](mailto:hello@example.com)', { agentLinks: true });
    expect(html).toContain('class="hl-alink" data-tip="https://shop.example.com/br120">BR120 brushed aluminium</a></li>');
    expect(html).toContain('href="mailto:hello@example.com" target="_blank" rel="noreferrer noopener" class="hl-alink" data-tip="mailto:hello@example.com">write to us</a>');
  });

  it('keeps an explicit markdown link title beside the indicator', () => {
    const html = renderMarkdown('[3M 2080](https://shop.example.com/3m "Matte black film")', { agentLinks: true });
    expect(html).toContain('class="hl-alink" data-tip="https://shop.example.com/3m" title="Matte black film">3M 2080</a>');
  });

  it('leaves every non-agent render exactly as it was', () => {
    const text = 'Look at [3M 2080](https://shop.example.com/3m) and `https://shop.example.com/3m`.';
    for (const options of [{}, { highlight: false }, { github: true }]) {
      const html = renderMarkdown(text, options);
      expect(html).toContain('<a href="https://shop.example.com/3m" target="_blank" rel="noreferrer noopener">3M 2080</a>');
      expect(html).toContain('class="hl-urlcode"');
      expect(html).not.toContain('hl-alink');
      expect(html).not.toContain('data-tip');
    }
  });

  it('leaves internal links, URL code, anchors and unsafe schemes alone in an agent reply', () => {
    expect(renderMarkdown('[a change](howlness:change/x)', { agentLinks: true })).toContain('class="hl-ilink" data-hl="howlness:change/x"');
    expect(renderMarkdown('[a change](howlness:change/x)', { agentLinks: true })).not.toContain('hl-alink');
    expect(renderMarkdown('[the doc](docs/x.md)', { agentLinks: true, fileExists: { key: 'k', has: () => true } })).toContain('class="hl-ilink" data-hl="howlness:file/docs%2Fx.md"');
    expect(renderMarkdown('[the doc](docs/x.md)', { agentLinks: true, fileExists: { key: 'k', has: () => true } })).not.toContain('hl-alink');
    const code = renderMarkdown('Open `https://shop.example.com/3m`.', { agentLinks: true });
    expect(code).toContain('class="hl-urlcode"');
    expect(code).not.toContain('hl-alink');
    expect(code).not.toContain('data-tip');
    const anchor = renderMarkdown('[jump](#section)', { agentLinks: true });
    expect(anchor).toContain('href="#section"');
    expect(anchor).not.toContain('hl-alink');
    const unsafe = renderMarkdown('[bad](javascript:alert)', { agentLinks: true });
    expect(unsafe).toContain('href="#"');
    expect(unsafe).not.toContain('hl-alink');
    expect(unsafe).not.toContain('data-tip');
  });

  it('keeps a non-agent and an agent render of the same text apart in the render cache', () => {
    const plainFirst = 'See [shop](https://shop.example.com/plain-first).';
    expect(renderMarkdown(plainFirst)).not.toContain('hl-alink');
    expect(renderMarkdown(plainFirst, { agentLinks: true })).toContain('hl-alink');
    expect(renderMarkdown(plainFirst)).not.toContain('hl-alink');
    const agentFirst = 'See [shop](https://shop.example.com/agent-first).';
    expect(renderMarkdown(agentFirst, { agentLinks: true })).toContain('hl-alink');
    expect(renderMarkdown(agentFirst)).not.toContain('hl-alink');
  });

  it('gives the sanitiser the options that keep the class, data-tip and target', () => {
    const html = renderMarkdown('[3M 2080](https://shop.example.com/film?x=1&y=2)', { agentLinks: true });
    expect(html).toContain('class="hl-alink" data-tip="https://shop.example.com/film?x=1&amp;y=2"');
    const [, config] = sanitize.mock.calls.at(-1)!;
    expect(config).toMatchObject({ ALLOW_DATA_ATTR: true });
    expect((config as { ADD_ATTR?: string[] }).ADD_ATTR).toEqual(expect.arrayContaining(['target', 'rel', 'data-mermaid']));
  });
});
