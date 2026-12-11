/**
 * Pure rules of the in-app text editor (`CodeEditor.svelte`) and of the places that save through it: indenting a
 * selection, telling a save conflict from another failure, and whether a read file can be edited at all.
 */

export const INDENT = '  ';

export interface TextEdit {
  value: string;
  start: number;
  end: number;
}

/**
 * Tab and Shift+Tab. A caret (or a selection inside one line) with Tab inserts the indent; a selection spanning lines
 * indents or outdents every line it touches, keeping those lines selected.
 */
export function indent(value: string, start: number, end: number, outdent = false): TextEdit {
  const multiLine = value.slice(start, end).includes('\n');
  if (!outdent && !multiLine) {
    return { value: value.slice(0, start) + INDENT + value.slice(end), start: start + INDENT.length, end: start + INDENT.length };
  }
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  // A selection ending right after a newline does not touch the next line.
  const lastChar = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const nextBreak = value.indexOf('\n', lastChar);
  const lineEnd = nextBreak < 0 ? value.length : nextBreak;
  const lines = value.slice(lineStart, lineEnd).split('\n');
  let firstShift = 0;
  let total = 0;
  const changed = lines.map((line, index) => {
    if (!outdent) {
      if (index === 0) firstShift = INDENT.length;
      total += INDENT.length;
      return INDENT + line;
    }
    const strip = line.startsWith(INDENT) ? INDENT.length : line.startsWith('\t') || line.startsWith(' ') ? 1 : 0;
    if (index === 0) firstShift = -strip;
    total -= strip;
    return line.slice(strip);
  });
  const block = changed.join('\n');
  const next = value.slice(0, lineStart) + block + value.slice(lineEnd);
  const newStart = Math.max(lineStart, start + firstShift);
  return { value: next, start: newStart, end: Math.max(newStart, end + total) };
}

/** Lines in a text, as the gutter numbers them (an empty text still has line 1). */
export const lineCount = (text: string): number => text.split('\n').length;

/** The engine refused a save because the file changed since it was opened (409). */
export const isConflict = (message: string): boolean => /changed on disk|no longer there|last changed by/i.test(message);

/** A read the editor can start from: text, whole, present, with a version to quote. */
export function canEdit(read: { binary: boolean; truncated: boolean; missing?: boolean; etag?: string } | null | undefined): boolean {
  return !!read && !read.binary && !read.truncated && !read.missing && typeof read.etag === 'string' && read.etag.length > 0;
}

/** Same text, whatever the line endings (a CRLF file read back after a save). */
export const sameText = (a: string, b: string): boolean => a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');
