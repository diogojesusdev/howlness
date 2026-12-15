/** Reading one file's unified patch (`git diff`) into rows the Files tab can draw. */
import { highlightLines } from './fileSnippet';

export type DiffMark = 'M' | 'A' | 'D';
export type DiffMode = 'head' | 'base';

export interface DiffRow {
  kind: 'add' | 'del' | 'ctx' | 'hunk' | 'note';
  text: string;
  oldLine?: number;
  newLine?: number;
}

/** The word shown for a change, in the tree and the changes list. */
export const MARK_WORD: Record<DiffMark, string> = { M: 'modified', A: 'added', D: 'deleted' };

/** Git's porcelain status (` M`, `??`, `D `, `R `…) as the one change it means to the reader. */
export function markOfStatus(status: string): DiffMark {
  const code = status.replace(/\s/g, '');
  if (code === '??' || code.includes('A') || code.includes('C')) return 'A';
  if (code.includes('D')) return 'D';
  return 'M';
}

/** The lines of a patch after its file header: hunks, context, additions and removals, with both line numbers. */
export function parsePatch(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  // A trailing newline is not one more line, but a blank line inside a hunk is context whose space an editor trimmed.
  for (const line of patch.replace(/\n+$/, '').split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hunk) {
      inHunk = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      rows.push({ kind: 'hunk', text: line });
      continue;
    }
    if (!inHunk) {
      if (/^Binary files .* differ$/.test(line) || line.startsWith('GIT binary patch')) rows.push({ kind: 'note', text: 'Binary file: it cannot be shown.' });
      continue;
    }
    if (line.startsWith('\\')) rows.push({ kind: 'note', text: line.slice(2) });
    else if (line.startsWith('+')) rows.push({ kind: 'add', text: line.slice(1), newLine: newLine++ });
    else if (line.startsWith('-')) rows.push({ kind: 'del', text: line.slice(1), oldLine: oldLine++ });
    else if (line.startsWith(' ') || line === '') rows.push({ kind: 'ctx', text: line.slice(1), oldLine: oldLine++, newLine: newLine++ });
  }
  return rows;
}

/** Fill the gaps between patch hunks from the working file, without guessing if the file changed meanwhile. */
export function fullFileDiff(content: string, patch: string): { rows: DiffRow[]; matched: boolean } {
  const text = content.replace(/\r\n/g, '\n');
  const lines = text === '' ? [] : (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
  const patchRows = parsePatch(patch);
  const rows: DiffRow[] = [];
  let oldLine = 1;
  let newLine = 1;
  const plain = () => ({
    rows: lines.map((line, index): DiffRow => ({ kind: 'ctx', text: line, newLine: index + 1 })),
    matched: false,
  });
  for (const row of patchRows) {
    if (row.kind === 'hunk') {
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row.text);
      if (!hunk) return plain();
      const oldStart = Number(hunk[1]) + (hunk[2] === '0' ? 1 : 0);
      const newStart = Number(hunk[3]) + (hunk[4] === '0' ? 1 : 0);
      if (newStart < newLine || newStart > lines.length + 1) return plain();
      while (newLine < newStart) {
        rows.push({ kind: 'ctx', text: lines[newLine - 1]!, oldLine: oldLine++, newLine: newLine++ });
      }
      if (oldLine !== oldStart) return plain();
    } else if (row.kind === 'del') {
      if (row.oldLine !== oldLine) return plain();
      rows.push(row);
      oldLine++;
    } else if (row.kind === 'ctx' || row.kind === 'add') {
      if (row.newLine !== newLine || row.text !== lines[newLine - 1] || (row.kind === 'ctx' && row.oldLine !== oldLine)) return plain();
      rows.push(row);
      newLine++;
      if (row.kind === 'ctx') oldLine++;
    } else {
      rows.push(row);
    }
  }
  while (newLine <= lines.length) {
    rows.push({ kind: 'ctx', text: lines[newLine - 1]!, oldLine: oldLine++, newLine: newLine++ });
  }
  return { rows, matched: true };
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Each row's text as syntax-coloured HTML, coloured the way the Files tab colours the file (`highlightLines`). The new
 * side (context and additions) and the old side (context and removals) are each coloured as one text, so a comment or
 * string that spans lines keeps its colour; hunk headers and notes stay plain.
 */
export function highlightDiff(rows: readonly DiffRow[], path: string): string[] {
  const newSide: number[] = [];
  const oldSide: number[] = [];
  rows.forEach((row, index) => {
    if (row.kind === 'ctx' || row.kind === 'add') newSide.push(index);
    if (row.kind === 'ctx' || row.kind === 'del') oldSide.push(index);
  });
  const out = rows.map((row) => escape(row.text));
  const newHtml = highlightLines(newSide.map((index) => rows[index].text), path);
  newSide.forEach((index, at) => { out[index] = newHtml[at] ?? out[index]; });
  const oldHtml = highlightLines(oldSide.map((index) => rows[index].text), path);
  oldSide.forEach((index, at) => { if (rows[index].kind === 'del') out[index] = oldHtml[at] ?? out[index]; });
  return out;
}
