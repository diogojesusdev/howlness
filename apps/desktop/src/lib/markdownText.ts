/** Markdown flattened to plain text on one line: what the reader sees, without backticks, fences and link targets. */
export function markdownPlain(text: string): string {
  return (text ?? '')
    .replace(/```[^\n]*\n?([\s\S]*?)(```|$)/g, ' $1 ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>\n]+>/g, '')
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/gm, '')
    .replace(/(`+)([^`]+?)\1/g, '$2')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])([*_])([^*_\n]+)\2(?=$|[\s).,;:!?])/g, '$1$3')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Markdown flattened to one plain line: what a list preview shows so backticks and fences do not appear. */
export function markdownPreview(text: string, max = 140): string {
  const flat = markdownPlain(text);
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}
