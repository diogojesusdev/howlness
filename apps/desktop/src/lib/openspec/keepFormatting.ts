import { diffSeq } from './textDiff';

/**
 * The rich-text editor writes Markdown in its own style (a blank line after
 * every heading, `-` bullets, …), so saving its output as is would reformat
 * the whole file for a one-word edit. This puts the user's edits back into
 * the file as it was written instead: every stretch of lines the user did not
 * touch keeps its original text, and only the stretches they changed take the
 * editor's Markdown.
 *
 * `original` is the file the editor was built from, `baseline` what the
 * editor made of it before any edit, `edited` what it makes of it now. Lines
 * that are the same in all three (anchors) line the three texts up; between
 * two anchors, the original is kept unless the user changed that stretch.
 * Inside a changed stretch the lines the user did not touch still keep their
 * original spelling (matched by `styleKey`), and the blank lines only the
 * editor added are left out.
 */
export function keepFormatting(original: string, baseline: string, edited: string): string {
  if (baseline === edited) return original;
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  // The file's final newline is kept as it is, apart from the lines.
  const lines = (text: string) => text.replace(/(\r?\n)+$/, '').split(/\r?\n/);
  const o = lines(original);
  const b = lines(baseline);
  const d = lines(edited);
  const toO = align(o, b);
  const toD = align(d, b);
  const anchors: Array<[number, number, number]> = [[-1, -1, -1]];
  for (let index = 0; index < b.length; index += 1) {
    const oi = toO[index];
    const di = toD[index];
    if (oi !== undefined && di !== undefined) anchors.push([index, oi, di]);
  }
  anchors.push([b.length, o.length, d.length]);
  const out: string[] = [];
  for (let k = 0; k < anchors.length - 1; k += 1) {
    const [b1, o1, d1] = anchors[k]!;
    const [b2, o2, d2] = anchors[k + 1]!;
    const before = b.slice(b1 + 1, b2);
    const after = d.slice(d1 + 1, d2);
    const changed = before.length !== after.length || before.some((line, index) => line !== after[index]);
    out.push(...(changed ? merge(o.slice(o1 + 1, o2), before, after) : o.slice(o1 + 1, o2)));
    if (b2 < b.length) out.push(o[o2]!);
  }
  const tail = /(\r?\n)+$/.exec(original)?.[0] ?? '';
  return out.join(eol) + tail;
}

/** One changed stretch: the user's lines, but the untouched ones as the original wrote them. */
function merge(o: string[], b: string[], d: string[]): string[] {
  const unused = o.map((line) => ({ line, key: styleKey(line), used: false }));
  const out: string[] = [];
  for (const op of diffSeq(b, d)) {
    if (op.type === 'add') out.push(op.value);
    if (op.type !== 'eq') continue;
    // Untouched by the user: written as the original has it. A blank line the original does not have is the editor's.
    const key = styleKey(op.value);
    const twin = unused.find((item) => !item.used && item.key === key);
    if (twin) {
      twin.used = true;
      out.push(twin.line);
    } else if (op.value.trim()) {
      out.push(op.value);
    }
  }
  return out;
}

/** A line without its Markdown spelling: bullet marker, emphasis markers, escapes and spacing. */
function styleKey(line: string): string {
  return line.trim()
    .replace(/^([*+-]|\d+[.)])\s+(\[[ xX]\]\s+)?/, (_, marker: string, box?: string) => `${/\d/.test(marker) ? '1.' : '-'} ${box ? box.toLowerCase() : ''}`)
    .replace(/__|\*\*/g, '**')
    .replace(/(^|[^*])[_*](?=\S)|(?<=\S)[_*](?=[^*]|$)/g, '$1')
    .replace(/\\([\\`*_{}\[\]()#+\-.!|>])/g, '$1')
    .replace(/\s+/g, ' ');
}

/** For each line of `b`, the index of the same line in `a` on their longest common subsequence. */
function align(a: string[], b: string[]): Array<number | undefined> {
  const map: Array<number | undefined> = new Array(b.length);
  let ai = 0;
  let bi = 0;
  for (const op of diffSeq(a, b)) {
    if (op.type === 'eq') map[bi++] = ai++;
    else if (op.type === 'del') ai++;
    else bi++;
  }
  return map;
}
