/**
 * The row a sent prompt is drawn under before the engine confirms it, and how it survives a payload replace.
 *
 * `store.sendMessage` draws the prompt at once with an optimistic id, and the engine's own row (`message.user`,
 * echoing the page's `clientId`) takes its place. The keyed thread and queue lists key by `clientId ?? id`, so that
 * replacement patches the existing DOM node instead of recreating it: recreating the newest row removes it for a
 * frame, the scroller clamps up to the shorter thread, and the follow flag can read that as the reader scrolling
 * back into the history (the "it jumped after I sent" report).
 */

import type { AttachmentRef } from '@howlness/protocol';

/** The id a pending prompt is drawn under: the `opt_` prefix keeps it apart from every id the engine generates. */
export function optimisticRowId(clientId: string): string {
  return `opt_${clientId}`;
}

/** The clientId behind an optimistic row id, or null for a row the engine wrote. */
export function pendingClientId(row: { id: string }): string | null {
  return row.id.startsWith('opt_') ? row.id.slice('opt_'.length) : null;
}

/**
 * The queue row drawn for a prompt: the pending row while this page holds it, or the engine's own row for it when the
 * page was reloaded (or reopened) between the send and the confirmation, which carries the same `clientId`.
 */
export function queueRowFor<T extends { id: string; clientId?: string | null }>(queue: readonly T[], clientId: string): T | undefined {
  return queue.find((row) => row.id === optimisticRowId(clientId) || row.clientId === clientId);
}

/**
 * The files of the queued prompts that an incoming queue event no longer holds: those rows are starting a turn of
 * their own, so the page keeps their files until that row arrives.
 */
export function leftQueue<T extends { clientId?: string | null; attachments?: AttachmentRef[] }>(
  previous: readonly T[],
  incoming: readonly T[],
): Map<string, AttachmentRef[]> {
  const staying = new Set(incoming.map((row) => row.clientId).filter((value): value is string => !!value));
  const files = new Map<string, AttachmentRef[]>();
  for (const row of previous) {
    if (row.clientId && row.attachments?.length && !staying.has(row.clientId)) files.set(row.clientId, row.attachments);
  }
  return files;
}

/**
 * The files the page drew with a prompt, for the engine's row that takes its place: an engine that publishes no
 * attachments with `message.user` leaves the drawn row as the page's only copy of them until a later payload refresh
 * carries the engine's row, so the confirmed prompt keeps its pictures instead of losing them while the turn runs.
 */
export function drawnAttachments(drawn: { id: string; attachments?: AttachmentRef[] } | undefined): AttachmentRef[] | undefined {
  return drawn?.attachments?.length ? drawn.attachments : undefined;
}

/**
 * The files the thread row for a prompt shows: the ones the engine published with the row, which every window can
 * trust (a reload, a second window, a prompt that started from the queue), and for an older engine that publishes
 * none, the page's own copy from the row it drew or the queue row it kept aside.
 */
export function userRowAttachments(published: readonly AttachmentRef[] | undefined, carried: AttachmentRef[] | undefined): AttachmentRef[] | undefined {
  return published?.length ? [...published] : carried;
}

/**
 * A payload's rows plus the prompts this page drew that the payload does not have yet: a refresh (a run ending, a
 * reconnect, a state change) must never make a just-sent prompt vanish and the thread shrink under the reader. Once
 * the payload carries the row, or its `clientId`, the drawn one is dropped.
 */
export function keepPending<T extends { id: string; clientId?: string | null }>(payload: readonly T[], drawn: readonly T[]): T[] {
  const present = new Set(payload.map((row) => row.id));
  const confirmed = new Set(payload.map((row) => row.clientId).filter((value): value is string => !!value));
  const kept = drawn.filter((row) => !present.has(row.id) && !(row.clientId && confirmed.has(row.clientId)));
  return kept.length ? [...payload, ...kept] : [...payload];
}
