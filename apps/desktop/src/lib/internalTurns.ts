import type { QueuedMessage, TimelineItem } from '@howlness/protocol';

/**
 * howlness steering its own agent (the stale-plan nudge, a tool call the model wrote as text) is not part of the
 * conversation: the message and the turn it starts stay out of the thread. What the user must see from that turn
 * still shows: a question, an approval, next-step buttons, an error, and that the conversation was compacted.
 */
const KEPT = new Set<TimelineItem['kind']>(['question', 'approval', 'next', 'error', 'links', 'compaction']);

export const isInternalMessage = (item: Pick<QueuedMessage, 'from'> | TimelineItem): boolean =>
  'from' in item && item.from === 'internal';

/** Whether a next-steps item is a capability card: a control the user must click, never the block a model revises. */
const isCapabilityCard = (item: TimelineItem): boolean =>
  item.kind === 'next' && item.steps.length > 0 && item.steps.every((step) => step.action?.kind === 'capability');

/**
 * The timeline without internal messages and the work of the turns they started (up to the next message).
 *
 * A hidden turn's `next` item is not a second block: the engine replaces the prompt's block in place, but an older
 * engine (and a timeline it saved) appended another one. Collapse it into the last visible next-steps block of the
 * same prompt — the hidden turn's call is the latest, so its steps win, at the position the user already saw. The
 * block keeps that item's id. A prompt with no visible block yet keeps the hidden turn's item (so steps shown only by
 * an internal turn still appear), and a message from outside starts a new prompt, so its block is left alone.
 */
export function withoutInternalTurns(items: TimelineItem[]): TimelineItem[] {
  if (!items.some(isInternalMessage)) return items;
  const out: TimelineItem[] = [];
  let hiding = false;
  /** Index in `out` of the prompt's visible next-steps block, when a hidden turn may still revise it. */
  let blockAt = -1;
  for (const item of items) {
    if (item.kind === 'user') {
      hiding = isInternalMessage(item);
      if (!hiding) blockAt = -1;
    }
    if (hiding && !KEPT.has(item.kind)) continue;
    if (hiding && item.kind === 'next' && !isCapabilityCard(item)) {
      const block = blockAt >= 0 ? out[blockAt] : undefined;
      if (block?.kind === 'next' && !isCapabilityCard(block)) {
        out[blockAt] = { ...block, at: item.at, steps: item.steps };
        continue;
      }
    }
    if (item.kind === 'next' && !isCapabilityCard(item)) blockAt = out.length;
    out.push(item);
  }
  return out;
}

/**
 * What a running internal turn is doing, in plain words for the live strip, and when it started. The thread hides
 * these turns on purpose, but the session still reads as working while one runs, so the strip says why.
 * The engine appends the end-of-turn plan check with an empty text (its prompt is never shown); any other internal
 * message carries its own text (a tool call the model wrote out as text), which has no plainer name than "finishing up".
 */
export function internalTurnActivity(items: TimelineItem[]): { label: string; since: string } | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.kind !== 'user') continue;
    if (!isInternalMessage(item)) return null;
    return { label: item.text.trim() ? 'Finishing up' : 'Checking the plan', since: item.at };
  }
  return null;
}

/** Whether the turn running now was started by an internal message: its live reply and steps stay hidden too. */
export function inInternalTurn(items: TimelineItem[]): boolean {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.kind === 'user') return isInternalMessage(item);
  }
  return false;
}
