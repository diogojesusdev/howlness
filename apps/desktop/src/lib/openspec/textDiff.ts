/**
 * Text diffs for the delta spec view: line by line, with the words that
 * changed marked inside paired lines. No DOM. Ported from the legacy tool's
 * `public/js/textDiff.js`.
 */

export type Op = 'eq' | 'del' | 'add';

export interface WordPart {
  text: string;
  changed: boolean;
}

export interface DiffRow {
  type: Op;
  text: string;
  parts?: WordPart[];
  /** Line number in the old text (not on added lines). */
  o?: number;
  /** Line number in the new text (not on removed lines). */
  n?: number;
}

export type ShownRow = DiffRow | { type: 'gap'; count: number };

const MAX_CELLS = 4_000_000;

/** The edit script turning `a` into `b`, by longest common subsequence. */
export function diffSeq(a: string[], b: string[]): Array<{ type: Op; value: string }> {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const out: Array<{ type: Op; value: string }> = a.slice(0, head).map((value) => ({ type: 'eq', value }));
  if (x.length * y.length > MAX_CELLS) {
    out.push(...x.map((value) => ({ type: 'del' as const, value })), ...y.map((value) => ({ type: 'add' as const, value })));
  } else {
    const width = y.length + 1;
    const table = new Uint32Array((x.length + 1) * width);
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        table[i * width + j] = x[i] === y[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        out.push({ type: 'eq', value: x[i]! });
        i++;
        j++;
      } else if (j < y.length && (i === x.length || table[i * width + j + 1]! >= table[(i + 1) * width + j]!)) {
        out.push({ type: 'add', value: y[j++]! });
      } else {
        out.push({ type: 'del', value: x[i++]! });
      }
    }
  }
  out.push(...a.slice(a.length - tail).map((value) => ({ type: 'eq' as const, value })));
  return out;
}

const tokens = (text: string) => text.split(/(\s+)/).filter((token) => token !== '');

/** The words of two lines, changed ones marked; `same` is the share of words both lines have (0..1). */
export function wordDiff(before: string, after: string): { before: WordPart[]; after: WordPart[]; same: number } {
  const ops = diffSeq(tokens(before), tokens(after));
  const side = (skip: Op) => ops.filter((op) => op.type !== skip).reduce<WordPart[]>((parts, op) => {
    const changed = op.type !== 'eq';
    const last = parts[parts.length - 1];
    if (last && last.changed === changed) last.text += op.value;
    else parts.push({ text: op.value, changed });
    return parts;
  }, []);
  const equal = ops.filter((op) => op.type === 'eq' && op.value.trim()).length;
  const words = Math.max(tokens(before).filter((token) => token.trim()).length, tokens(after).filter((token) => token.trim()).length);
  return { before: side('add'), after: side('del'), same: words ? equal / words : 1 };
}

/**
 * Rows of a line diff. A deleted line and the added line that replaces it get
 * `parts` (the words, changed ones marked) when they are alike enough to help.
 */
export function lineDiff(before: string | null | undefined, after: string | null | undefined): DiffRow[] {
  const lines = (text: string | null | undefined) => (text === null || text === undefined ? [] : String(text).replace(/\r\n?/g, '\n').split('\n'));
  const ops = diffSeq(lines(before), lines(after));
  const rows: DiffRow[] = [];
  for (let i = 0; i < ops.length;) {
    if (ops[i]!.type === 'eq') {
      rows.push({ type: 'eq', text: ops[i++]!.value });
      continue;
    }
    const dels: string[] = [];
    const adds: string[] = [];
    while (i < ops.length && ops[i]!.type !== 'eq') (ops[i]!.type === 'del' ? dels : adds).push(ops[i++]!.value);
    const paired: Array<WordPart[] | null> = dels.map(() => null);
    const pairedAdds: Array<WordPart[] | null> = adds.map(() => null);
    let next = 0;
    dels.forEach((del, d) => {
      for (let a = next; a < adds.length; a++) {
        if (!del.trim() || !adds[a]!.trim()) continue;
        const words = wordDiff(del, adds[a]!);
        if (words.same >= 0.4) {
          paired[d] = words.before;
          pairedAdds[a] = words.after;
          next = a + 1;
          break;
        }
      }
    });
    dels.forEach((text, d) => rows.push({ type: 'del', text, ...(paired[d] && { parts: paired[d]! }) }));
    adds.forEach((text, a) => rows.push({ type: 'add', text, ...(pairedAdds[a] && { parts: pairedAdds[a]! }) }));
  }
  return rows;
}

/** The rows with the old (`o`) and new (`n`) line number of each. */
export function numberRows(rows: DiffRow[]): DiffRow[] {
  let o = 0;
  let n = 0;
  return rows.map((row) => ({
    ...row,
    ...(row.type !== 'add' && { o: ++o }),
    ...(row.type !== 'del' && { n: ++n }),
  }));
}

/** Hides runs of unchanged lines longer than the context around changes. */
export function collapseRows(rows: DiffRow[], context = 2): ShownRow[] {
  const keep = rows.map((row) => row.type !== 'eq');
  const near = keep.map((_, i) => {
    for (let k = Math.max(0, i - context); k <= Math.min(rows.length - 1, i + context); k++) if (keep[k]) return true;
    return false;
  });
  const out: ShownRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (near[i]) {
      out.push(rows[i]!);
      continue;
    }
    let end = i;
    while (end < rows.length && !near[end]) end++;
    if (end - i <= 1) out.push(rows[i]!);
    else out.push({ type: 'gap', count: end - i });
    i = end - 1;
  }
  return out;
}
