import type { HookOutcomeKind, TimelineItem } from '@howlness/protocol';

type ToolItem = Extract<TimelineItem, { kind: 'tool' }>;

const isPending = (item: ToolItem) => item.ok === undefined && !item.resultText;

/**
 * The hook outcomes the reader has to answer for: a refusal (the call did not run), a hook that broke or timed out (the
 * call went on without it), work sent back to the agent, and a question the hook put to the user. Everything else a hook
 * can do — pass, note, act, change the args, rewrite the answer, change nothing — leaves the thread as it stands, and the
 * tool card or the message already shows the result: those rows are the working history, not news.
 */
const TROUBLESOME: ReadonlySet<HookOutcomeKind> = new Set<HookOutcomeKind>(['denied', 'failed', 'redo', 'asked']);

/**
 * A hook row with nothing to answer for: no run is still going and none refused, failed, sent work back or asked the
 * user. These rows go inside the chapter they ran in; the others stay in the thread.
 */
export function isQuietHook(item: Extract<TimelineItem, { kind: 'hook' }>): boolean {
  return !item.runs.some((run) => run.state === 'running' || TROUBLESOME.has(run.outcome));
}

/**
 * What the agent is doing right now, for the live line under the thread: "Working" while a tool runs (its row in the running
 * chapter says which), else the reply being written, else the reasoning. Null when nothing runs.
 */
export function liveActivity(timeline: readonly TimelineItem[], opts: { running: boolean; replying: boolean; thinking: boolean }): string | null {
  if (!opts.running) return null;
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const item = timeline[index];
    if (item.kind === 'user') break;
    if (item.kind === 'tool' && isPending(item)) return 'Working';
  }
  if (opts.replying) return 'Writing the reply';
  if (opts.thinking) return 'Thinking';
  return 'Working';
}

/** The newest line of the reasoning still streaming: the one thing the live strip shows that the thread does not. */
export function thoughtLine(thought: string): string {
  return thought.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean).at(-1)?.slice(0, 160) ?? '';
}
