import { artifactRefOf } from './fileQuote';
import type { InternalTarget } from './internalLinks';
import { openInternal } from './openInternal';
import { GOTO_ITEM_EVENT } from './quoteJump';

/** Where a prompt's quote leads: an artifact, a file (with its line range), or null for text quoted from the thread. */
export function quoteTarget(quote: string): InternalTarget | null {
  const artifact = artifactRefOf(quote);
  if (artifact) return { kind: 'artifact', id: artifact.id };
  const file = /^File `([^`]+)`(?:, lines? (\d+)(?:[–-](\d+))?)?/.exec(quote);
  if (file) return { kind: 'file', path: file[1]!, from: file[2] ? Number(file[2]) : null, to: file[3] ? Number(file[3]) : null };
  return null;
}

/**
 * A quote chip was clicked: take the reader to what it quotes. An artifact or file opens in its tab; a passage from
 * the conversation scrolls the thread to the message that holds it. `excludeId` is the message the chip sits in, so a
 * text fallback never lands back on the prompt that carries the quote.
 */
export function openQuote(quote: string, excludeId?: string | null): void {
  const target = quoteTarget(quote);
  if (target) openInternal(target);
  else window.dispatchEvent(new CustomEvent(GOTO_ITEM_EVENT, { detail: { text: quote, ...(excludeId ? { excludeId } : {}) } }));
}
