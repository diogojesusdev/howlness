import { isQuietReply, type MessageSender, type TimelineItem } from '@howlness/protocol';

type UserItem = Extract<TimelineItem, { kind: 'user' }>;

export { isQuietReply };

/** Kinds that always make a notification's turn worth the user's attention, wherever they sit in it. */
const LOUD_KINDS = new Set<TimelineItem['kind']>(['question', 'approval', 'next', 'error']);

/** An automatic report or question the app sent a session about another (not a handoff, not a lead's recovery). */
export const isNotification = (item: TimelineItem): item is UserItem =>
  item.kind === 'user' && item.from === 'app' && !!item.sender && item.text.trimStart().startsWith('howlness:');

export interface NotificationGroup {
  count: number;
  /** The agent had nothing to tell the user about any of them. */
  quiet: boolean;
  /** Its turn still runs, so what came of it is not known yet. */
  running: boolean;
  senders: MessageSender[];
  /** Each notification of the group, with what the agent did about it that the thread does not show on its own. */
  turns: Array<{ notice: UserItem; work: TimelineItem[] }>;
}

const isLoud = (item: TimelineItem): boolean =>
  LOUD_KINDS.has(item.kind) || (item.kind === 'assistant' && item.text.trim() !== '' && !isQuietReply(item.text));

/** The turn's closing message: what comes before it is narration between tool calls. */
const finalReply = (turn: TimelineItem[]): TimelineItem | undefined => turn.findLast((item) => item.kind === 'assistant' && item.text.trim() !== '');

/**
 * The thread with automatic notifications folded: a notification and the work it started (reasoning, tools, replies)
 * collapse into one head row, "Received N notifications from <session>", unless the agent had something to tell the
 * user. Consecutive quiet turns share one head. A turn whose closing reply says something, or that holds a question, an
 * approval, next steps or an error, keeps its own head and shows just that. The rest of each turn (reasoning, tools,
 * narration) is kept in the group's `turns`, which the opened head shows inside itself, so opening it never spills
 * loose rows into the thread. While the last turn still runs (`running`) its words do not count: they may be narration.
 */
export function groupNotifications(items: TimelineItem[], running = false): { items: TimelineItem[]; groups: Map<string, NotificationGroup> } {
  const groups = new Map<string, NotificationGroup>();
  if (!items.some(isNotification)) return { items, groups };

  const out: TimelineItem[] = [];
  let open: { head: UserItem; quiet: boolean } | null = null;
  let index = 0;
  while (index < items.length) {
    const first = items[index]!;
    let end = index + 1;
    while (end < items.length && items[end]!.kind !== 'user') end += 1;
    const turn = items.slice(index, end);
    index = end;

    if (!isNotification(first)) {
      open = null;
      out.push(...turn);
      continue;
    }
    const last = running && end >= items.length;
    const closing = finalReply(turn);
    const kept = turn.slice(1).filter((item) => LOUD_KINDS.has(item.kind) || (!last && item === closing && isLoud(item)));
    const loud = kept.length > 0;
    const sender = first.sender!;
    const shown = turn.slice(1).filter((item) => kept.includes(item) || item.kind === 'links');
    const work = turn.slice(1).filter((item) => !shown.includes(item));
    const group = open && !loud ? groups.get(open.head.id) : undefined;
    if (open && group && open.quiet && !loud) {
      group.count += 1;
      group.running = last;
      group.turns.push({ notice: first, work });
      if (!group.senders.some((known) => known.sessionId === sender.sessionId && known.commandId === sender.commandId)) group.senders.push(sender);
      continue;
    }
    groups.set(first.id, { count: 1, quiet: !loud, running: last, senders: [sender], turns: [{ notice: first, work }] });
    open = { head: first, quiet: !loud };
    out.push(first, ...shown);
  }
  return { items: out, groups };
}

/** Whether the turn running now answers a notification: its live reply and steps stay out of the thread until it ends. */
export function inNotificationTurn(items: TimelineItem[]): boolean {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.kind === 'user') return isNotification(item);
  }
  return false;
}
