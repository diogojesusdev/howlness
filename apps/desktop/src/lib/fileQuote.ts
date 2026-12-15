import { checkQuoteLabel } from './checkQuote';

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

const ARTIFACT_PREFIX = 'Artifact `';
/** The longest artifact text sent with a whole-artifact quote; past this the agent is told to read it. */
export const ARTIFACT_QUOTE_LIMIT = 12000;

const fenceFor = (text: string) => (text.includes('```') ? '````' : '```');
const artifactHead = (artifact: { id: string; title: string }) =>
  `${ARTIFACT_PREFIX}${artifact.title.replace(/`/g, "'")}\` (howlness:artifact/${artifact.id})`;

/**
 * A whole artifact. The composer holds this reference; `store.expandQuotes` swaps it for the artifact's text when the
 * message is sent, so the agent gets a snapshot of what the user quoted.
 */
export function artifactQuote(artifact: { id: string; title: string }): string {
  return artifactHead(artifact);
}

/** Text the user selected in an artifact: kept as selected. */
export function artifactSelectionQuote(artifact: { id: string; title: string }, selected: string): string {
  const text = selected.trim();
  const clipped = text.length > SNIPPET_LIMIT ? `${text.slice(0, SNIPPET_LIMIT)}…` : text;
  const fence = fenceFor(clipped);
  return `${artifactHead(artifact)}, selection:\n${fence}\n${clipped}\n${fence}`;
}

/** The artifact a quote points at; `snippet` when it carries a selection or a snapshot rather than the bare reference. */
export function artifactRefOf(quote: string): { id: string; title: string; snippet: boolean } | null {
  const match = /^Artifact `([^`]*)` \(howlness:artifact\/([^)\s]+)\)([\s\S]*)$/.exec(quote);
  return match ? { title: match[1]!, id: match[2]!, snippet: match[3]!.length > 0 } : null;
}

/** What a whole-artifact quote becomes when the message is sent: its text as it is now, or how to read it. */
export function artifactSnapshot(read: { artifact: { id: string; title: string; kind: string; filename: string }; content: string; binary: boolean; truncated: boolean; missing?: boolean }): string {
  const head = artifactHead(read.artifact);
  if (read.missing) return `${head}: its file is missing from the app data folder.`;
  if (read.binary) return `${head}: ${read.artifact.kind === 'image' ? 'an image' : `the file ${read.artifact.filename}`}; read it with read_artifacts.`;
  if (read.truncated || read.content.length > ARTIFACT_QUOTE_LIMIT) return `${head}: too long to quote here; read it with read_artifacts.`;
  const fence = fenceFor(read.content);
  return `${head}, as it was when this message was sent:\n${fence}\n${read.content}\n${fence}`;
}

/** For the composer: whether a quote is a file or an artifact, and the one line that names it. */
export function quoteLabel(quote: string): { file: boolean; artifact?: boolean; check?: boolean; label: string } {
  // A check's result carries its own text, not a path: the review folder is outside the workspace.
  const check = checkQuoteLabel(quote);
  if (check) return { file: false, check: true, label: check };
  const artifact = artifactRefOf(quote);
  if (artifact) return { file: false, artifact: true, label: `${artifact.title}${artifact.snippet ? ' (selection)' : ''}` };
  if (!quote.startsWith(PREFIX)) return { file: false, label: quote };
  const head = quote.split('\n', 1)[0].replace(/:$/, '');
  return { file: true, label: head.slice('File '.length).replace(/`/g, '') };
}
