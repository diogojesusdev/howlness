import { Lexer } from 'marked';

/** Periods that belong to a common abbreviation, not to the end of its sentence. */
const ABBREVIATIONS = new Set([
  'approx.', 'b.a.', 'b.s.', 'co.', 'corp.', 'dept.', 'dr.', 'e.g.', 'etc.', 'fig.', 'i.e.', 'inc.', 'jr.', 'ltd.',
  'm.a.', 'm.d.', 'm.s.', 'mr.', 'mrs.', 'ms.', 'no.', 'ph.d.', 'prof.', 'sr.', 'st.', 'vs.',
]);
/** Dotted initialisms such as U.S., a.m. and i.e. end a sentence only when the prose says so. */
const DOTTED_ABBREVIATION = /(?:^|[^\p{L}\p{N}])(?:\p{L}\.){2,}$/u;

/** A period only closes a sentence when it is not an abbreviation and the next word is not a continuation. */
function closesSentence(text: string, match: RegExpExecArray): boolean {
  if (match[0][0] !== '.') return true;
  if (/^\p{Ll}/u.test(text.slice(match.index + match[0].length))) return false;
  const before = text.slice(0, match.index + 1);
  const word = before.match(/[\p{L}.]+\.$/u)?.[0].toLowerCase() ?? '';
  return !ABBREVIATIONS.has(word) && !DOTTED_ABBREVIATION.test(before);
}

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
    // Only prose sentence ends count: not punctuation in links/code, abbreviations, or a wrapped line mid-sentence.
    if (token.type === 'text' || token.type === 'br') {
      for (const match of token.raw.matchAll(/[.!?]\s+(?=\S)/g)) {
        if (!closesSentence(token.raw, match)) continue;
        start = offset + match.index + match[0].length;
      }
    }
    offset += token.raw.length;
  }

  return { body: source.slice(0, start).trimEnd(), ask: source.slice(start).trimStart() };
}
