import type { Finding } from '@howlness/protocol';

/** The lines a finding or comment covers, as `L12` or `L10-L12`. */
function lineAnchor(start: number | null | undefined, end: number | null | undefined): string {
  if (!end && !start) return '';
  const last = end ?? start!;
  const first = start && start < last ? start : null;
  return first ? `#L${first}-L${last}` : `#L${last}`;
}

/** A GitHub blob link pinned to a commit, so it keeps showing the code that was reviewed. */
export function githubBlobUrl(
  review: { host: string; repo: string },
  sha: string | null | undefined,
  file: string,
  start?: number | null,
  end?: number | null,
): string | null {
  if (!review.host || !review.repo || !sha || !file) return null;
  return `https://${review.host}/${review.repo}/blob/${sha}/${file.split('/').map(encodeURIComponent).join('/')}${lineAnchor(start, end)}`;
}

/**
 * A `vscode://` link that opens a file of the scope's folder at a line. The folder is the
 * user's working copy, which may be on another branch than the reviewed commit.
 */
export function vscodeUrl(folder: string | null | undefined, file: string, line?: number | null): string | null {
  if (!folder || !file) return null;
  const root = folder.replaceAll('\\', '/').replace(/\/+$/, '');
  const absolute = `${root}/${file.replace(/^\/+/, '')}`;
  return `vscode://file/${encodeURI(absolute.startsWith('/') ? absolute.slice(1) : absolute)}${line ? `:${line}:1` : ''}`;
}

/** A Markdown fence long enough that the code inside cannot close it. */
function fence(code: string, info: string): string {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}${info}\n${code}\n${ticks}`;
}

/**
 * The text of a line comment drafted from a finding: the problem, the fix in words and,
 * when the reviewer gave the replacement code, a GitHub suggestion block the author can apply.
 */
export function findingComment(finding: Finding): string {
  const suggestion = (finding.suggestion ?? finding.code ?? '').replace(/\s+$/, '');
  return [
    finding.problem.trim(),
    finding.fix?.trim(),
    suggestion && finding.line ? fence(suggestion, 'suggestion') : null,
  ].filter(Boolean).join('\n\n');
}

/**
 * The lines `from`..`to` of the new file as the pull request's patch shows them (added and
 * context lines), or null when the patch does not show all of them: the code a suggestion replaces.
 */
export function newSideLines(patch: string, from: number, to: number): string[] | null {
  const seen = new Map<number, string>();
  let next = 0;
  let inHunk = false;
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      next = Number(hunk[1]);
      inHunk = true;
      continue;
    }
    if (!inHunk || line.startsWith('\\') || line.startsWith('-')) continue;
    if (line.startsWith('diff --git')) {
      inHunk = false;
      continue;
    }
    if (line.startsWith('+') || line.startsWith(' ')) {
      seen.set(next, line.slice(1));
      next += 1;
    }
  }
  const lines: string[] = [];
  for (let at = from; at <= to; at += 1) {
    const text = seen.get(at);
    if (text === undefined) return null;
    lines.push(text);
  }
  return lines;
}

/** The suggested replacement of a finding, whichever field the reviewer used. */
export const findingSuggestion = (finding: Finding): string => (finding.suggestion ?? finding.code ?? '').replace(/\s+$/, '');

/** Markdown for showing code in the UI, with a language guessed from the file name. */
export function codeBlock(code: string, file = ''): string {
  const ext = /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase() ?? '';
  return fence(code.replace(/\s+$/, ''), ext);
}

const at = (file: string, start?: number | null, end?: number | null, sha?: string | null) =>
  `${file}${end ? `:${start && start < end ? `${start}-` : ''}${end}` : ''}${sha ? ` @ ${sha.slice(0, 7)}` : ''}`;

/**
 * A finding as a quote for a Copilot discussion. When the proposed comment was edited, both the original finding and
 * the current proposal are kept, each labelled, so the conversation knows which is which.
 */
export function findingQuote(finding: Finding, proposed: string | null | undefined, sha?: string | null): string {
  const where = at(finding.file, finding.startLine, finding.line, sha);
  const original = [`AI finding (${finding.severity}) on ${where}:`, finding.problem.trim(), finding.fix ? `Fix: ${finding.fix.trim()}` : '']
    .filter(Boolean).join('\n');
  const text = proposed?.trim();
  if (!text || text === findingComment(finding).trim()) return original;
  return `${original}\n\nMy proposed review comment (edited):\n${text}`;
}

/** A GitHub review thread as a quote: who said what, on which line. */
export function threadQuote(
  thread: { path: string; line: number | null; outdated: boolean; body: string; replies: { body: string }[] },
  name: (index: number) => string,
  sha?: string | null,
): string {
  const head = `GitHub review thread on ${at(thread.path, null, thread.line, sha)}${thread.outdated ? ' (outdated)' : ''}:`;
  const posts = [thread.body, ...thread.replies.map((reply) => reply.body)].map((body, index) => `${name(index)}: ${body.trim()}`);
  return [head, ...posts].join('\n');
}
