/**
 * Quotes that point at files in the working folder, added from the Artifacts tab. They travel in the same list as
 * passages quoted from the conversation (`store.quotes`), so the engine and the composer need nothing new: the text
 * itself says what it is. A whole file is a reference the agent reads; a line range carries the lines, unless they are
 * too long to send, when it is a reference with the range.
 */

/** The longest snippet sent with a line-range quote; past this the quote names the range only. */
export const SNIPPET_LIMIT = 4000;

const PREFIX = 'File `';

/** A whole file, by path. */
export function fileQuote(path: string): string {
  return `${PREFIX}${path}\``;
}

/** Lines `start`..`end` (1-based, inclusive) of `content`, from the file at `path`. */
export function linesQuote(path: string, content: string, start: number, end: number): string {
  const lines = content.split(/\r?\n/);
  const from = Math.max(1, Math.min(start, end));
  const to = Math.min(lines.length, Math.max(start, end));
  const range = from === to ? `line ${from}` : `lines ${from}–${to}`;
  const snippet = lines.slice(from - 1, to).join('\n');
  if (snippet.length > SNIPPET_LIMIT) return `${fileQuote(path)}, ${range} (read them from the file)`;
  const fence = snippet.includes('```') ? '````' : '```';
  return `${fileQuote(path)}, ${range}:\n${fence}\n${snippet}\n${fence}`;
}

/** The 1-based lines a selection between two character offsets covers. A selection ending at a line start stops before it. */
export function lineRange(content: string, selectionStart: number, selectionEnd: number): { start: number; end: number } {
  const from = Math.min(selectionStart, selectionEnd);
  let to = Math.max(selectionStart, selectionEnd);
  if (to > from && content[to - 1] === '\n') to -= 1;
  const lineAt = (offset: number) => content.slice(0, offset).split('\n').length;
  return { start: lineAt(from), end: lineAt(to) };
}

/**
 * Where text selected in a rendered view (the markdown preview) sits in the source: the lines of its first and last
 * non-empty line, found in order. Null when either is not in the source as written (rendering changed it).
 */
export function findLines(content: string, selected: string): { start: number; end: number } | null {
  const wanted = selected.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (wanted.length === 0) return null;
  const source = content.split(/\r?\n/);
  const first = source.findIndex((line) => line.includes(wanted[0]));
  if (first < 0) return null;
  const lastText = wanted[wanted.length - 1];
  for (let index = first; index < source.length; index += 1) {
    if (source[index].includes(lastText)) return { start: first + 1, end: index + 1 };
  }
  return null;
}

/** For the composer: whether a quote is a file, and the one line that names it. */
export function quoteLabel(quote: string): { file: boolean; label: string } {
  if (!quote.startsWith(PREFIX)) return { file: false, label: quote };
  const head = quote.split('\n', 1)[0].replace(/:$/, '');
  return { file: true, label: head.slice('File '.length).replace(/`/g, '') };
}
