import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

/**
 * Trims old tool output from what a PI model is sent, also in the middle of a long turn (ADR-0096). Only the bulk goes:
 * every message, every tool call and the recent results stay, and each trimmed result says how to read it back. The
 * conversation file is never changed.
 *
 * Changing an old message makes the provider re-write its cache from that point, so results are trimmed in big batches,
 * oldest first, and one that is trimmed stays trimmed: between two batches the prompt prefix does not move.
 */

/** Results shorter than this are not worth a placeholder. */
const MIN_RESULT_CHARS = 1500;
/** The latest tool output kept in full, whatever happens. */
export const KEEP_RECENT_CHARS = 80_000;
/** What a batch must free: little when the cache is cold (the prompt is re-written anyway), a lot when it is warm. */
export const COLD_BATCH_CHARS = 32_000;
export const WARM_BATCH_CHARS = 160_000;
/** A warm batch must earn back the rewrite within this many model calls; the best of the values replayed over real sessions. */
export const PAYBACK_CALLS = 20;
/** What a token costs when it is not read from the cache, against one that is, when the model's prices are not known. */
export const DEFAULT_REWRITE = 12;
const CHARS_PER_TOKEN = 4;
/** Instructions and small answers the agent works by: never trimmed. */
const KEEP_TOOLS = new Set(['pin_skill', 'skill', 'ask_user', 'set_goal', 'todo_write', 'todo_tick']);

interface Block { type: string; text?: string; id?: string; name?: string; arguments?: unknown }
export interface TrimMessage { role: string; content?: unknown; toolCallId?: string; toolName?: string }

export interface TrimState {
  /** The last tool call whose result was trimmed: it and every one before it stay trimmed. */
  through?: string;
}

const blocks = (message: TrimMessage): Block[] => (Array.isArray(message.content) ? message.content as Block[] : []);
const sizeOf = (message: TrimMessage): number => (typeof message.content === 'string'
  ? message.content.length
  : blocks(message).reduce((sum, block) => sum + (block.type === 'text' ? block.text?.length ?? 0 : block.type === 'image' ? 6000 : JSON.stringify(block.arguments ?? '').length), 0));

/** Which results can go: long ones that are not a skill's instructions. */
function trimmable(messages: TrimMessage[]): Array<{ index: number; id: string; size: number }> {
  const keep = new Set<string>();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const block of blocks(message)) {
      if (block.type === 'toolCall' && block.id && /SKILL\.md/i.test(JSON.stringify(block.arguments ?? ''))) keep.add(block.id);
    }
  }
  return messages.flatMap((message, index) => {
    if (message.role !== 'toolResult' || !message.toolCallId || keep.has(message.toolCallId) || KEEP_TOOLS.has(message.toolName ?? '')) return [];
    const size = sizeOf(message);
    return size >= MIN_RESULT_CHARS ? [{ index, id: message.toolCallId, size }] : [];
  });
}

/**
 * Decides whether a new batch is due and returns the state to keep, and how many characters could still go when the cache
 * is cold (so Smart compact does not start over a conversation that a trim alone makes small).
 */
export function planTrim(messages: TrimMessage[], state: TrimState, cold: boolean, rewrite = DEFAULT_REWRITE): { state: TrimState; spare: number } {
  const all = trimmable(messages);
  const from = state.through ? all.findIndex((entry) => entry.id === state.through) + 1 : 0;
  let recent = 0;
  let end = all.length;
  while (end > from && recent + all[end - 1]!.size <= KEEP_RECENT_CHARS) recent += all[--end]!.size;
  const batch = all.slice(from, end);
  const freed = batch.reduce((sum, entry) => sum + entry.size, 0);
  // What a warm cache must write again: everything after the first trimmed result that stays.
  const tail = batch.length ? messages.slice(batch[0]!.index).reduce((sum, message) => sum + sizeOf(message), 0) - freed : 0;
  const due = batch.length > 0 && (cold ? freed >= COLD_BATCH_CHARS : freed >= WARM_BATCH_CHARS && freed * PAYBACK_CALLS >= tail * rewrite);
  return due ? { state: { through: batch[batch.length - 1]!.id }, spare: 0 } : { state, spare: freed >= COLD_BATCH_CHARS ? freed : 0 };
}

/** The messages with every result up to `state.through` replaced by a note that says how to get it back. */
export function applyTrim<T extends TrimMessage>(messages: T[], state: TrimState, sessionId: string): T[] {
  if (!state.through) return messages;
  const all = trimmable(messages);
  const last = all.findIndex((entry) => entry.id === state.through);
  if (last < 0) return messages;
  const out = [...messages];
  for (const entry of all.slice(0, last + 1)) {
    const message = messages[entry.index]!;
    out[entry.index] = {
      ...message,
      content: [{
        type: 'text',
        text: `[Old ${message.toolName ?? 'tool'} output left out to keep the context small (${entry.size} characters). If you need it again: `
          + `read_session with session_id ${sessionId}, part=item and item=${entry.id} returns it in full, or run the tool again.]`,
      }],
    };
  }
  return out;
}

export interface TrimHost {
  sessionId: string;
  enabled: () => boolean;
  /** Whether the prompt cache is cold for the call about to be made. */
  cold: () => boolean;
  /** How many times dearer a rewritten token is than a cached one for the model in use; undefined when unknown. */
  rewrite: () => number | undefined;
  state: () => TrimState;
  /** A new batch was trimmed. */
  save: (state: TrimState) => void;
  /** Tokens that a trim could still free on a cold cache. */
  spare: (tokens: number) => void;
}

export const trimExtension = (host: TrimHost) => (pi: ExtensionAPI): void => {
  pi.on('context', (event) => {
    if (!host.enabled()) return undefined;
    const messages = event.messages as unknown as TrimMessage[];
    const before = host.state();
    const plan = planTrim(messages, before, host.cold(), host.rewrite());
    if (plan.state.through !== before.through) host.save(plan.state);
    host.spare(Math.floor(plan.spare / CHARS_PER_TOKEN));
    const trimmed = applyTrim(messages, plan.state, host.sessionId);
    return trimmed === messages ? undefined : { messages: trimmed as never };
  });
};
