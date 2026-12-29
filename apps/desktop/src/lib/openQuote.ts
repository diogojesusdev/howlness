import { MY_NOTES_QUOTE, messageQuote, type MessageQuote, type SentQuote } from '@howlness/protocol';
import { artifactRefOf, quoteLabel } from './fileQuote';
import type { IconName } from './icons';
import type { InternalTarget } from './internalLinks';
import { openInternal } from './openInternal';
import { GOTO_ITEM_EVENT } from './quoteJump';
import { store } from './store.svelte';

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
 * the conversation scrolls the thread to the message that holds it, and a passage of My notes opens the notes. `excludeId` is the message the chip sits in, so a
 * text fallback never lands back on the prompt that carries the quote. A quote that knows its message goes there first.
 */
export function openQuote(quote: SentQuote, excludeId?: string | null): void {
  const { text, source } = messageQuote(quote);
  if (source === MY_NOTES_QUOTE) {
    store.tab = 'workspace';
    store.pickScopeView('notes');
    return;
  }
  const target = quoteTarget(text);
  if (target) openInternal(target);
  else window.dispatchEvent(new CustomEvent(GOTO_ITEM_EVENT, { detail: { text, ...(source ? { id: source } : {}), ...(excludeId ? { excludeId } : {}) } }));
}

/** The icon of a quote row: an artifact, a file, a passage of My notes (the notes tab's icon) or of the thread. */
export function quoteIcon(quote: MessageQuote): IconName {
  const shown = quoteLabel(quote.text);
  return shown.artifact ? 'artifact' : shown.file ? 'file-code' : quote.source === MY_NOTES_QUOTE ? 'square-pen' : 'quote';
}
