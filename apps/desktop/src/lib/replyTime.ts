import { fmtDuration } from './format';

export interface ReplyTime {
  /** What sits inline at the end of the reply, e.g. "12.3s". */
  text: string;
  /** What the app's tooltip says on hover. */
  tip: string;
}

/** The generation time of one assistant reply, or null when the backend did not measure it. */
export function replyTime(ms: number | null | undefined): ReplyTime | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  const text = fmtDuration(ms);
  if (!text) return null;
  return { text, tip: `Time the model took to generate this reply: ${text}` };
}
