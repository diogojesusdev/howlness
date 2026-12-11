import type { TimelineItem } from '@howlness/protocol';

/** A cancelled prompt is shown on the prompt itself: `byPrompt` maps the user item's id to its cancelled record's id. */
export interface FoldedTimeline {
  items: TimelineItem[];
  byPrompt: Map<string, string>;
}

/**
 * Folds each cancelled record into the user message it belongs to (the nearest earlier prompt with the same text), so a
 * stopped turn appears once. A cancelled record with no matching prompt stays as its own item.
 */
export function foldCancelled(timeline: readonly TimelineItem[]): FoldedTimeline {
  const byPrompt = new Map<string, string>();
  const items: TimelineItem[] = [];
  for (const item of timeline) {
    if (item.kind === 'cancelled') {
      const prompt = [...items].reverse().find((entry) => entry.kind === 'user' && !byPrompt.has(entry.id) && entry.text.trim() === item.text.trim());
      if (prompt) {
        byPrompt.set(prompt.id, item.id);
        continue;
      }
    }
    items.push(item);
  }
  return { items, byPrompt };
}

/** A message as a Markdown blockquote. Empty lines stay inside the quote. */
export function quoteBlock(text: string): string {
  const body = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '').replace(/^\s*\n/, '');
  if (!body.trim()) return '';
  return body.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');
}

/**
 * The draft with `message` quoted at its end: an existing draft is kept and a blank line separates the two. The result
 * ends with a blank line so the user can type the reply right below the quote. An empty message changes nothing.
 */
export function appendQuote(draft: string, message: string): string {
  const quote = quoteBlock(message);
  if (!quote) return draft;
  const base = draft.replace(/\s+$/, '');
  return `${base ? `${base}\n\n` : ''}${quote}\n\n`;
}
