import { describe, expect, it } from 'vitest';
import { checkAnswerQuote, checkHead, checkLinesQuote, checkQuoteLabel, checkSelectionQuote, checkWholeQuote, CHECK_QUOTE_LIMIT } from './checkQuote';

describe('quotes of what a check produced', () => {
  it('names the check and the file, and never reads as a workspace path', () => {
    const quote = checkWholeQuote('Code review', 'api.md', '# api\n\nNothing to fix.\n');
    expect(quote).toBe('Check result `Code review` · api.md (whole file):\n```\n# api\n\nNothing to fix.\n```');
    // No `File ` prefix: the review file lives outside the workspace, so a file link would not open.
    expect(quote.startsWith('File `')).toBe(false);
    expect(quote).not.toContain('howlness:file');
  });

  it('carries a line range, and says the range when the lines are too long to carry', () => {
    const text = 'one\ntwo\nthree\nfour\n';
    expect(checkLinesQuote('Code review', 'web.md', text, 2, 3)).toBe('Check result `Code review` · web.md, lines 2–3:\n```\ntwo\nthree\n```');
    expect(checkLinesQuote('Code review', 'web.md', text, 2, 2)).toContain(', line 2:');
    expect(checkLinesQuote('Code review', 'web.md', text, 2, 99)).toContain('two\nthree\nfour');
    expect(checkLinesQuote('Code review', 'web.md', 'x'.repeat(5000), 1, 1)).toContain('too long to carry');
  });

  it('quotes a selection as selected, and nothing for an empty one', () => {
    expect(checkSelectionQuote('Code quality', 'answer.md', '  a finding  ')).toBe('Check result `Code quality` · answer.md, selection:\n```\na finding\n```');
    expect(checkSelectionQuote('Code quality', '', '   ')).toBe('');
  });

  it("quotes a check answer under the check it belongs to", () => {
    expect(checkAnswerQuote('Code quality', 'No findings.\n')).toBe("Check result `Code quality`, its session's answer:\n```\nNo findings.\n```");
    expect(checkAnswerQuote('Code quality', '  ')).toBe('');
  });

  it('keeps backticks in the check name from breaking the header', () => {
    expect(checkHead('Code `review`', 'api.md')).toBe("Check result `Code 'review'` · api.md");
  });

  it('names where to read a document too long to quote', () => {
    expect(checkWholeQuote('Code review', 'api.md', 'x'.repeat(CHECK_QUOTE_LIMIT + 1))).toContain('too long to quote here');
  });

  it('gives the composer chip the header line, and null for other quotes', () => {
    expect(checkQuoteLabel(checkLinesQuote('Code review', 'api.md', 'one\ntwo\n', 1, 2))).toBe('Check result `Code review` · api.md, lines 1–2');
    expect(checkQuoteLabel('File `src/a.ts`')).toBeNull();
    expect(checkQuoteLabel('just words')).toBeNull();
  });
});
