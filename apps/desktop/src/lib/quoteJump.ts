/**
 * Finding the message a quote points back to. A quote chip carries the message id when it was made from the thread, but
 * an old quote or one made outside a message may only have its text; then the last other message whose prose holds the
 * quote's opening words wins. Pure, so the matching rules are unit-tested.
 */

/** The DOM event a quote chip sends to take the reader to the quoted message. */
export const GOTO_ITEM_EVENT = 'howl-goto-item';

export interface QuoteCandidate {
  id: string;
  /** The message's own prose: no quote chips or other chips that repeat quoted words. */
  prose: string;
}

/** How many characters of the quote are enough to recognise its message. */
export const QUOTE_PROBE = 60;

/** Collapses runs of whitespace so a quote matches text split across lines, nodes and blocks. */
export const normalizeQuoteText = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The opening words of a quote used for the text fallback. */
export const quoteProbe = (text: string): string => normalizeQuoteText(text).slice(0, QUOTE_PROBE);

/**
 * The id of the message a quote came from: its source id when that message is still there, otherwise the last other
 * message whose prose contains the quote's opening words. `excludeId` is the message holding the clicked chip (its own
 * prompt), which is never the quoted source when the id is missing or stale.
 */
export function matchQuote(
  candidates: readonly QuoteCandidate[],
  quote: { source?: string | null; text: string },
  excludeId?: string | null,
): string | null {
  if (quote.source && candidates.some((item) => item.id === quote.source)) return quote.source;
  const probe = quoteProbe(quote.text);
  if (!probe) return null;
  const heldAt = excludeId ? candidates.findIndex((item) => item.id === excludeId) : -1;
  // A quote in a message quotes what came before it: look there first (replies after it may repeat the quoted words).
  const before = heldAt >= 0 ? candidates.slice(0, heldAt) : candidates;
  const findLast = (list: readonly QuoteCandidate[]): string | null => {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      if (normalizeQuoteText(list[index]!.prose).includes(probe)) return list[index]!.id;
    }
    return null;
  };
  return findLast(before) ?? (heldAt >= 0 ? findLast(candidates.slice(heldAt + 1)) : null);
}
