import type { QueuedMessage, TimelineItem } from '@howlness/protocol';

/**
 * howlness steering its own agent (the stale-plan nudge, a tool call the model wrote as text) is not part of the
 * conversation: the message and the turn it starts stay out of the thread. What the user must see from that turn
 * still shows: a question, an approval, next-step buttons, an error.
 */
const KEPT = new Set<TimelineItem['kind']>(['question', 'approval', 'next', 'error', 'links']);

export const isInternalMessage = (item: Pick<QueuedMessage, 'from'> | TimelineItem): boolean =>
  'from' in item && item.from === 'internal';

/** The timeline without internal messages and the work of the turns they started (up to the next message). */
export function withoutInternalTurns(items: TimelineItem[]): TimelineItem[] {
  if (!items.some(isInternalMessage)) return items;
  const out: TimelineItem[] = [];
  let hiding = false;
  for (const item of items) {
    if (item.kind === 'user') hiding = isInternalMessage(item);
    if (hiding && !KEPT.has(item.kind)) continue;
    out.push(item);
  }
  return out;
}

/** Whether the turn running now was started by an internal message: its live reply and steps stay hidden too. */
export function inInternalTurn(items: TimelineItem[]): boolean {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.kind === 'user') return isInternalMessage(item);
  }
  return false;
}
