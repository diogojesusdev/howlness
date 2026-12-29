import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GOTO_ITEM_EVENT, matchQuote, normalizeQuoteText, quoteProbe, QUOTE_PROBE } from './quoteJump';

const candidates = [
  { id: 'u1', prose: 'Please quote the verify note' },
  { id: 'a1', prose: 'B1 — no `verify.md`: the archived report is missing from the review folder.' },
  { id: 'u2', prose: 'Why is verify missing?' },
];

describe('matchQuote', () => {
  it('uses the source message id while that message is still there', () => {
    expect(GOTO_ITEM_EVENT).toBe('howl-goto-item');
    expect(matchQuote(candidates, { source: 'u1', text: 'Why is verify missing?' })).toBe('u1');
  });

  it('falls back to the last message whose prose holds the quote when the id is missing or stale', () => {
    const quote = { text: 'the archived report is missing from the review' };
    expect(matchQuote(candidates, quote)).toBe('a1');
    expect(matchQuote(candidates, { source: 'gone', text: quote.text })).toBe('a1');
  });

  it('leaves seen text out of the quoting message when the source is missing', () => {
    expect(matchQuote(candidates, { text: 'Why is verify missing?' }, 'u2')).toBeNull();
    // Without an exclusion, the same words still resolve to the message that holds them.
    expect(matchQuote(candidates, { text: 'Why is verify missing?' })).toBe('u2');
  });

  it('prefers a message before the quoting prompt over a later reply that repeats the quoted words', () => {
    const thread = [
      { id: 'u1', prose: 'Explain the engine' },
      { id: 'a1', prose: 'The cost line is computed from the usage record below.' },
      { id: 'u2', prose: 'What does that mean?' },
      { id: 'a2', prose: 'You asked about: The cost line is computed from the usage record below.' },
    ];
    expect(matchQuote(thread, { text: 'The cost line is computed from the usage record below.' }, 'u2')).toBe('a1');
    // A prompt without an earlier copy can still fall back to a later mention.
    const noEarlier = [{ id: 'a0', prose: 'hello' }, { id: 'u2', prose: 'empty' }, { id: 'a2', prose: 'later copy of the words' }];
    expect(matchQuote(noEarlier, { text: 'later copy of the words' }, 'u2')).toBe('a2');
  });

  it('normalises whitespace and block boundaries the way selection text is read', () => {
    const prose = 'The cost line is\ncomputed from the usage record.\n\n- First item\n- Second item';
    expect(normalizeQuoteText(' a \n\t b ')).toBe('a b');
    expect(matchQuote([{ id: 'a2', prose }], { text: 'The cost line   is computed from the usage record.  - First item - Second item' })).toBe('a2');
    expect(matchQuote([{ id: 'a2', prose }], { text: '  computed from\nthe usage  ' })).toBe('a2');
  });

  it('matches prose, not words that only sit inside a quote chip on another prompt', () => {
    const cards = [...candidates, { id: 'u3', prose: 'How could the user generate that verify?' }];
    expect(matchQuote(cards, { text: 'the archived report is missing' }, 'u3')).toBe('a1');
    // A message whose prose no longer holds the words does not match, even if its chip once did.
    expect(matchQuote([{ id: 'u3', prose: 'How could the user generate that verify?' }], { text: 'the archived report is missing' }, 'u3')).toBeNull();
  });

  it('uses only the opening probe, ignores blank quotes and takes the newest match', () => {
    expect(quoteProbe('  one\n two   three ')).toBe('one two three');
    expect(QUOTE_PROBE).toBe(60);
    const long = 'a'.repeat(60);
    expect(matchQuote([{ id: 'old', prose: `${long} old` }, { id: 'new', prose: `${long} new` }], { text: `${long} and more words` })).toBe('new');
    expect(matchQuote(candidates, { text: '   ' })).toBeNull();
  });
});

describe('quote chip wiring', () => {
  it('keeps a source-less quote chip clickable and dispatches its text', () => {
    const chip = readFileSync(new URL('./components/PromptChip.svelte', import.meta.url), 'utf8');
    expect(chip).toContain("attachment?.kind === 'image' || !!quote));");
    expect(chip).toContain('else if (quote) {');
    expect(chip).toContain('text: quote.text');
    expect(chip).toContain("closest<HTMLElement>('[data-find-id]')?.dataset.findId");
    expect(chip).toContain('<span class="hl-pref-hint">click to find it</span>');
  });

  it('sends the quoting message exclusion from the sent quote blocks and keeps the composer quote row', () => {
    const chat = readFileSync(new URL('./components/ChatView.svelte', import.meta.url), 'utf8');
    expect(chat).toContain('{@render sentQuotes(item.quotes.map(messageQuote), item.id)}');
    expect(chat).toContain('openQuote(quote, itemId)');
    expect(chat).toContain('GOTO_ITEM_EVENT');
    expect(chat).toContain('data-find-id');
    const composer = readFileSync(new URL('./components/Composer.svelte', import.meta.url), 'utf8');
    expect(composer).toContain('onclick={() => openQuote(quote)}');
    const open = readFileSync(new URL('./openQuote.ts', import.meta.url), 'utf8');
    expect(open).toContain('GOTO_ITEM_EVENT');
    expect(open).toContain('excludeId');
    // A quote that knows the message it came from goes there before any text matching.
    expect(open).toContain('...(source ? { id: source } : {})');
  });

  it('scrolls and flashes the rendered item rather than its display:contents holder', () => {
    const chat = readFileSync(new URL('./components/ChatView.svelte', import.meta.url), 'utf8');
    expect(chat).toContain('function quoteElement(holder: HTMLElement): HTMLElement');
    expect(chat).toContain("node.scrollIntoView({ block: 'center', behavior: 'smooth' })");
    expect(chat).toContain('flash(node)');
    const css = readFileSync(new URL('./theme/base.css', import.meta.url), 'utf8');
    expect(css).toContain('.hl-flash { animation: hl-flash 1.4s ease-out; }');
  });
});
