import type { SubagentOutcome } from '@howlness/protocol';

/** The part of a sub-agent timeline row the badge reads. */
export interface SubagentBadgeInput {
  state: 'running' | 'done' | 'error' | 'interrupted';
  outcome?: SubagentOutcome | null;
  reason?: string;
}

export interface SubagentBadge {
  /** One word. */
  text: 'running' | 'done' | 'partial' | 'blocked' | 'ended' | 'failed' | 'interrupted';
  /** The Chip tone: ok, warn, err, info, or empty for neutral. */
  tone: 'ok' | 'warn' | 'err' | 'info' | '';
  /** The card's left edge colour class. */
  edge: 'running' | 'done' | 'partial' | 'failed' | 'ended' | 'interrupted';
  title: string;
}

/**
 * The one word on a sub-agent's card. A finished turn is not a finished task: a worker without the tools it needed
 * still ends its turn normally, so "done" is shown only when the sub-agent itself reported `complete`
 * (`report_outcome`). One that ended without reporting is "ended": we know it stopped, not that it succeeded.
 */
export function subagentBadge(item: SubagentBadgeInput): SubagentBadge {
  const why = item.reason ? ` ${item.reason}` : '';
  if (item.state === 'running') return { text: 'running', tone: 'info', edge: 'running', title: 'The sub-agent works on the task now' };
  if (item.state === 'interrupted') {
    return { text: 'interrupted', tone: 'warn', edge: 'interrupted', title: 'The app stopped while this sub-agent ran, so it never finished: what it had done is in its own session' };
  }
  if (item.state === 'error') {
    return { text: 'failed', tone: 'err', edge: 'failed', title: 'The sub-agent stopped or failed: its last message is in its own session' };
  }
  switch (item.outcome) {
    case 'complete': return { text: 'done', tone: 'ok', edge: 'done', title: 'The sub-agent reported the task complete' };
    case 'partial': return { text: 'partial', tone: 'warn', edge: 'partial', title: `The sub-agent did only part of the task.${why}` };
    case 'blocked': return { text: 'blocked', tone: 'err', edge: 'failed', title: `The sub-agent could not do the main part of the task.${why}` };
    default: return { text: 'ended', tone: '', edge: 'ended', title: 'The sub-agent finished its turn without saying whether the task succeeded: read its report' };
  }
}
