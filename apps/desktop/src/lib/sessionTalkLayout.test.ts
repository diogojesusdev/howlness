import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Source checks for how an opened inline message between sessions (SessionTalk) is sized in the log. */
const read = (relative: string): string => readFileSync(new URL(relative, import.meta.url), 'utf8');

describe('the opened inline message between sessions', () => {
  const talk = read('./components/SessionTalk.svelte');
  const tokens = read('./theme/tokens.css');
  const rule = (selector: string): string => {
    const at = talk.indexOf(`  ${selector} {`);
    return at === -1 ? '' : talk.slice(at, talk.indexOf('\n', at));
  };

  it('opens wider than the history output column by a set amount', () => {
    const extra = tokens.match(/--talk-open-measure:\s*calc\(var\(--prose-measure\)\s*\+\s*(\d+)px\)/);
    expect(extra, 'tokens.css defines --talk-open-measure from --prose-measure').not.toBeNull();
    expect(Number(extra![1])).toBeGreaterThan(0);
  });

  it('spans the log row and clamps to the chat column, while the closed row stays in the measure column', () => {
    const full = rule('.hl-talk-full');
    expect(full).toContain('grid-column: 1 / -1');
    expect(full).toContain('width: min(100%, var(--talk-open-measure))');
    expect(rule('.hl-talk-main')).toContain('grid-column: 2');
  });

  it('lets its prompt and answer read at the panel width instead of the history paragraph cap', () => {
    expect(talk).toContain('.hl-talk-full :global(.hl-prose.hl-prose-history > :is(p, h1, h2, h3, h4, h5, h6, ul, ol, blockquote, dl, dt, dd, hr)) { max-width: 100%; }');
  });

  it('renders the opened block outside the measure column', () => {
    const section = talk.slice(talk.indexOf('<section class="hl-talk"'), talk.indexOf('</section>'));
    const full = section.indexOf('<div class="hl-talk-full">');
    const mainEnd = section.indexOf('</div>\n  </div>\n  {#if open}');
    expect(full).toBeGreaterThan(mainEnd);
    expect(mainEnd).toBeGreaterThan(-1);
  });
});
