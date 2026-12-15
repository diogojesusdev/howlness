import { SNIPPET_LIMIT } from './fileQuote';

/**
 * Quotes taken from what a check of a change produced. A code review writes one Markdown file per repo into the
 * change's review folder, which lives **outside** the workspace — so a quote must not read like a file path the agent
 * could open: it names the check and the file, then carries the text itself.
 *
 * A check that wrote nothing (Code quality, SonarQube) leaves its session's answer instead, quoted the same way.
 */

/** The longest whole document sent with a quote; past this the quote names where to read it. */
export const CHECK_QUOTE_LIMIT = 12000;

const fenceFor = (text: string) => (text.includes('```') ? '````' : '```');
const tidy = (text: string) => text.replace(/`/g, "'").trim();

/** `Check result \`Code review\` · api.md`: the line every quote of a produced file starts with. */
export function checkHead(check: string, source: string): string {
  return `Check result \`${tidy(check)}\`${source ? ` · ${source}` : ''}`;
}

const tooLong = (head: string) => `${head}: too long to quote here; read it in the check's result in the OpenSpec progress column.`;

/** The whole document of a check's file. */
export function checkWholeQuote(check: string, source: string, text: string): string {
  const head = checkHead(check, source);
  const body = text.replace(/\s+$/, '');
  if (body.length > CHECK_QUOTE_LIMIT) return tooLong(head);
  return `${head} (whole file):\n${fenceFor(body)}\n${body}\n${fenceFor(body)}`;
}

/** Lines `start`..`end` (1-based, inclusive) of a check's file. */
export function checkLinesQuote(check: string, source: string, text: string, start: number, end: number): string {
  const head = checkHead(check, source);
  const lines = text.split(/\r?\n/);
  const from = Math.max(1, Math.min(start, end));
  const to = Math.min(lines.length, Math.max(start, end));
  const snippet = lines.slice(from - 1, to).join('\n');
  if (snippet.length > SNIPPET_LIMIT) return `${head}, ${from === to ? `line ${from}` : `lines ${from}–${to}`} (too long to carry: read it in the check's result).`;
  return `${head}, ${from === to ? `line ${from}` : `lines ${from}–${to}`}:\n${fenceFor(snippet)}\n${snippet}\n${fenceFor(snippet)}`;
}

/** Text the reader selected in a rendered document. */
export function checkSelectionQuote(check: string, source: string, selected: string): string {
  const head = checkHead(check, source);
  const text = selected.trim();
  if (!text) return '';
  if (text.length > SNIPPET_LIMIT) return tooLong(`${head}, selection`);
  return `${head}, selection:\n${fenceFor(text)}\n${text}\n${fenceFor(text)}`;
}

/** The finished session's own answer, for a check that wrote no file. */
export function checkAnswerQuote(check: string, text: string): string {
  const head = checkHead(check, '');
  const body = text.replace(/\s+$/, '').trimStart();
  if (!body) return '';
  if (body.length > CHECK_QUOTE_LIMIT) return tooLong(`${head} (its session's answer)`);
  return `${head}, its session's answer:\n${fenceFor(body)}\n${body}\n${fenceFor(body)}`;
}

/** The one line a composer chip shows for a check quote, or null when the quote is not one. */
export function checkQuoteLabel(quote: string): string | null {
  const match = /^Check result `[^`]*`[^\n]*:/.exec(quote);
  return match ? match[0].replace(/:$/, '') : null;
}
