/** What "Quote selection" over the files of a pull request puts in its chat. */

/** One line of the diff the selection touches, with the part of its text that is selected. */
export interface PickedLine {
  path: string;
  kind: 'add' | 'del' | 'ctx';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

/** The longest text one quote keeps, as `store.quoteInto` clips it: a first question's quotes are not clipped there. */
const LIMIT = 4000;
const SIGNS = { add: '+', del: '-', ctx: ' ' } as const;

const clip = (text: string): string => (text.length > LIMIT ? `${text.slice(0, LIMIT)}…` : text);
const at = (sha: string | null | undefined): string => (sha ? ` @ ${sha.slice(0, 7)}` : '');

/** `path:3-5 @ abc1234`: how a quote names lines of the pull request. */
export function linesRef(path: string, from: number, to: number, sha?: string | null): string {
  return `${path}:${from < to ? `${from}-` : ''}${to}${at(sha)}`;
}

/** Selected text of a file that is not its code, such as a comment under a line. */
export function fileTextQuote(path: string, text: string, sha?: string | null): string {
  return clip(`${path}${at(sha)}\n\n${text.trim()}`);
}

/** One quote per file, in the order selected. Lines are numbered as the new file has them, removed-only ones as before. */
export function selectionQuotes(lines: PickedLine[], sha?: string | null): string[] {
  const files = new Map<string, PickedLine[]>();
  for (const line of lines) files.set(line.path, [...(files.get(line.path) ?? []), line]);
  return [...files].flatMap(([path, all]) => {
    // A drag often ends at the start of the next line, which is touched but has nothing selected.
    const first = all.findIndex((line) => line.text !== '');
    if (first < 0) return [];
    let last = all.length - 1;
    while (all[last]!.text === '') last -= 1;
    const picked = all.slice(first, last + 1);
    const now = picked.flatMap((line) => (line.newLine ? [line.newLine] : []));
    const numbers = now.length ? now : picked.flatMap((line) => (line.oldLine ? [line.oldLine] : []));
    const removed = picked.some((line) => line.kind === 'del');
    const code = picked.map((line) => (removed ? `${SIGNS[line.kind]}${line.text}` : line.text)).join('\n');
    const head = numbers.length ? linesRef(path, numbers[0]!, numbers.at(-1)!, sha) : `${path}${at(sha)}`;
    return [clip(`${head}${now.length ? '' : ' (removed lines)'}\n\n${code}`)];
  });
}
