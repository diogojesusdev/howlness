/**
 * Reads the buttons out of Svelte markup for the guard tests: where a tag ends is not the first `>` (an arrow function
 * in an attribute has one), so it is walked with its braces and quotes.
 */
export interface KitTag {
  tag: string;
  /** The whole opening tag. */
  open: string;
  /** What follows it, up to the closing tag (empty for a self-closed one). */
  body: string;
  line: number;
  start: number;
}

export function kitTags(source: string, names: readonly string[]): KitTag[] {
  const text = source.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ' '));
  const found: KitTag[] = [];
  for (const match of text.matchAll(new RegExp(`<(${names.join('|')})(?=[\\s>/])`, 'g'))) {
    let depth = 0;
    let quote = '';
    let end = match.index + match[0].length;
    for (; end < text.length; end += 1) {
      const char = text[end]!;
      if (quote) {
        if (char === '\\') end += 1;
        else if (char === quote) quote = '';
      } else if ((char === '"' || char === "'" || char === '`')) quote = char;
      else if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0) break;
    }
    const open = text.slice(match.index, end + 1);
    const close = open.endsWith('/>') ? -1 : text.indexOf(`</${match[1]}>`, end);
    found.push({ tag: match[1]!, open, body: close < 0 ? '' : text.slice(end + 1, close), line: text.slice(0, match.index).split('\n').length, start: match.index });
  }
  return found;
}

/** The value of a plain text attribute, or the literal start of a template one (`label={`Delete ${name}`}`). */
export const textAttr = (open: string, name: string): string | null =>
  open.match(new RegExp(`\\s${name}=(?:"([^"{]*)"|\\{\`([^\`$]*))`))?.slice(1).find((value) => value !== undefined) ?? null;

/** The words a button shows after its icon, as far as they are plain text. */
export const shownWords = (body: string): string => body.replace(/^\s*(?:\{#if [^}]*\}[\s\S]*?\{\/if\}|<Icon\b[^>]*\/>|\s)+/, '').match(/^[^<{]*/)?.[0].trim() ?? '';

/** The icon a button starts with, when it is a literal one. */
export const leadIcon = (body: string): string | null => body.match(/^\s*(?:\{#if [^}]*\}\s*<Spinner[^>]*\/>\s*\{:else\}\s*)?<Icon name="([^"]+)"/)?.[1] ?? null;
