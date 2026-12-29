import { messageQuote, QUOTE_NOTE_LIMIT, type MessageQuote, type SentQuote } from '@howlness/protocol';

/** What a quote carries besides its text: the user's note, and who wrote it and where, for a passage of the thread. */
export type QuoteExtra = Omit<MessageQuote, 'text'>;

/**
 * The strip above the composer with one more quote at its end. `limit` is the longest text kept (cut with `…`). The
 * same text quoted again is not a second row: a note given with it is added to the row's note. Null when the strip is
 * already full (`max`); an empty text changes nothing.
 */
export function withQuote(list: MessageQuote[], text: string, limit: number, max: number, extra: QuoteExtra = {}): MessageQuote[] | null {
  const value = text.trim();
  if (!value) return list;
  const clipped = value.length > limit ? `${value.slice(0, limit)}…` : value;
  const note = extra.note?.trim().slice(0, QUOTE_NOTE_LIMIT) ?? '';
  const same = list.findIndex((quote) => quote.text === clipped);
  if (same >= 0) {
    if (!note) return list;
    const old = list[same]!;
    const merged = old.note ? `${old.note}\n${note}` : note;
    return list.map((quote, index) => (index === same ? { ...quote, note: merged.slice(0, QUOTE_NOTE_LIMIT) } : quote));
  }
  if (list.length >= max) return null;
  const quote: MessageQuote = { text: clipped };
  if (note) quote.note = note;
  if (extra.author) quote.author = extra.author;
  if (extra.source) quote.source = extra.source;
  return [...list, quote];
}

/** The quotes as the engine takes them: a note that is only spaces is dropped, the rest kept as written. */
export function sendableQuotes(list: SentQuote[]): MessageQuote[] {
  return list.map(messageQuote).filter((quote) => quote.text.trim());
}
