import type { EngineEvent, TimelineItem } from '@howlness/protocol';

export type NextStepsEvent = Extract<EngineEvent, { type: 'next_steps' }>;
export type NextStepsTimelineItem = Extract<TimelineItem, { kind: 'next' }>;

/**
 * The timeline item a `next_steps` event draws. Its id is the engine item id when the event carries one, so a later
 * call in the same turn finds and replaces the row in place; an older engine has no `itemId`, so the event seq names it
 * as before.
 */
export function nextStepsTimelineItem(event: NextStepsEvent): NextStepsTimelineItem {
  return { kind: 'next', id: event.itemId ?? `n_${event.seq}`, at: event.at, steps: event.steps };
}

/** Replaces the next item with the same id in place (keeping its position), or appends it. */
export function upsertNextItem(timeline: readonly TimelineItem[], item: NextStepsTimelineItem): TimelineItem[] {
  const index = timeline.findIndex((entry) => entry.id === item.id);
  if (index < 0) return [...timeline, item];
  return timeline.map((entry, at) => (at === index ? item : entry));
}
