import type { ChangeSummary, SessionSummary } from '@howlness/protocol';

/**
 * The change card's stage ribbon: Propose → Apply → Sync → Archive, one segment each, derived from the change's real
 * stage state. Propose and Apply come from the change's step (the same rule as the step rail, `steps.ts`); Sync is
 * done once a Sync run of the change finished (the rule the graph uses, `syncFinished` in changeGraph.ts); Archive is
 * done only when the change itself is archived. A change whose tasks are ticked but whose verify.md is still to be written
 * stays on Apply, as the Next button says (Apply verifies it). A stage that decides the next step is `current` (amber), the ones
 * before it `done` (filled), and the ones after it `todo` (grey).
 */
export const RIBBON_STAGES = ['Propose', 'Apply', 'Sync', 'Archive'] as const;

export type RibbonStage = (typeof RIBBON_STAGES)[number];
export type RibbonState = 'done' | 'current' | 'todo';

export interface RibbonSegment {
  name: RibbonStage;
  state: RibbonState;
}

/** The engine's label (`summarize` in parse.ts) for every task ticked and verify.md missing: Apply still has to verify. */
export const READY_TO_VERIFY = 'Ready to verify';

/** A session that finished Sync: the same rule as the graph's `syncFinished`. */
const syncFinished = (sessions: readonly SessionSummary[]): boolean => sessions.some((session) =>
  session.openspec?.stage === 'Sync' && session.state !== 'running' && session.state !== 'needs'
  && session.state !== 'error' && session.state !== 'interrupted');

/**
 * The four segments of a change's stage ribbon. `sessions` are the change's sessions (for a finished Sync run); the
 * change's summary already says whether it is archived and which step it stands on.
 */
export function ribbonSegments(
  change: Pick<ChangeSummary, 'stepIndex' | 'archived' | 'tasks'> & Partial<Pick<ChangeSummary, 'label'>>,
  sessions: readonly SessionSummary[] = [],
): RibbonSegment[] {
  if (change.archived) return RIBBON_STAGES.map((name) => ({ name, state: 'done' as const }));
  const synced = syncFinished(sessions);
  const tasksDone = !!change.tasks && change.tasks.total > 0 && change.tasks.done >= change.tasks.total
    && change.label !== READY_TO_VERIFY;
  const proposeDone = change.stepIndex > 0;
  const applyDone = change.stepIndex > 1 || (proposeDone && (tasksDone || synced));
  const states: Record<RibbonStage, RibbonState> = {
    Propose: proposeDone ? 'done' : 'current',
    Apply: applyDone ? 'done' : proposeDone ? 'current' : 'todo',
    Sync: synced ? 'done' : applyDone ? 'current' : 'todo',
    // Once Sync finished, Archive is the one thing left; Apply done without Sync yet keeps Sync current.
    Archive: synced ? 'current' : 'todo',
  };
  return RIBBON_STAGES.map((name) => ({ name, state: states[name] }));
}

/** The word a segment's tooltip and accessible name use for its state. */
export function ribbonStateLabel(state: RibbonState): string {
  return state === 'done' ? 'done' : state === 'current' ? 'in progress' : 'not started';
}

/** The ribbon's accessible summary, e.g. "Propose done, Apply in progress, Sync not started, Archive not started". */
export function ribbonLabel(segments: readonly { name: string; state: RibbonState }[]): string {
  return segments.map((segment) => `${segment.name} ${ribbonStateLabel(segment.state)}`).join(', ');
}
