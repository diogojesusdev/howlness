import { fmtDuration } from './format';

export interface ReplyTime {
  /** What sits inline at the end of the reply, e.g. "12.3s". */
  text: string;
  /** What the app's tooltip says on hover. */
  tip: string;
}

/** The time shown at the end of an assistant reply: the whole turn when measured, else the model's last generation. */
export interface ReplyTail {
  ms: number;
  /** True when `ms` is the whole turn (prompt to reply), false when it is only the model's last request. */
  wholeTurn: boolean;
}

/** Picks the time a reply's tail shows: the whole turn when the engine measured it, else the model's generation. */
export function replyTail(item: { durationMs?: number | null; turnMs?: number | null }): ReplyTail | null {
  if (typeof item.turnMs === 'number' && Number.isFinite(item.turnMs) && item.turnMs >= 0) return { ms: item.turnMs, wholeTurn: true };
  if (typeof item.durationMs === 'number' && Number.isFinite(item.durationMs) && item.durationMs >= 0) return { ms: item.durationMs, wholeTurn: false };
  return null;
}

/** The time of one assistant reply — the whole turn, or the model's generation — or null when not measured. */
export function replyTime(ms: number | null | undefined, wholeTurn = false): ReplyTime | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  const text = fmtDuration(ms);
  if (!text) return null;
  return {
    text,
    tip: wholeTurn ? `Time the whole turn took, from the prompt to this reply: ${text}` : `Time the model took to generate this reply: ${text}`,
  };
}
