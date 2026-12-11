import { Lexer } from 'marked';

/** Split a combined body only when it ends in a prose question, not a list or code block. */
export function splitQuestionBody(text: string): { body: string; ask: string } {
  const source = text.trim();
  const last = Lexer.lex(source).filter((token) => token.type !== 'space').at(-1);
  if (last?.type !== 'paragraph' || !/\?[*_~`]*$/.test(last.raw.trim())) {
    return { body: '', ask: source };
  }

  const paragraph = last.raw.trimEnd();
  const paragraphStart = source.length - paragraph.length;
  let start = paragraphStart;
  let offset = paragraphStart;
  for (const token of Lexer.lexInline(paragraph)) {
    // Only prose boundaries count: punctuation in links and inline code is not a sentence break.
    if (token.type === 'text' || token.type === 'br') {
      for (const match of token.raw.matchAll(/[.!?][ \t]+(?=\S)|\n+/g)) {
        start = offset + match.index + match[0].length;
      }
    }
    offset += token.raw.length;
  }

  return { body: source.slice(0, start).trimEnd(), ask: source.slice(start).trimStart() };
}
