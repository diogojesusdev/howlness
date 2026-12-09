import type { ChangeCost, SessionSummary } from '@howlness/protocol';
import { STEP_NAMES, stepOfAction, type StageDef } from './stages.js';

/**
 * What a change cost, per step of the bar (Phase 4.7). MAI Workstation's
 * `creditsByStep` added up Copilot credits; howlness adds up each session's
 * `costUsd`. A session counts for the step of its stage; one of no stage (the
 * change's orchestrator) counts as `other`.
 */

const round = (value: number) => Math.round(value * 10_000) / 10_000;

/** `stageOf(session)` is the stage a session runs, when known. */
export function creditsByStep<T extends { costUsd: number }>(
  sessions: T[],
  stageOf: (session: T) => string | null | undefined,
  stages?: StageDef[],
): ChangeCost {
  const steps = STEP_NAMES.map(() => 0);
  let other = 0;
  for (const session of sessions) {
    const usd = Number(session.costUsd) || 0;
    if (!(usd > 0)) continue;
    const step = stepOfAction(stageOf(session), stages);
    if (step >= 0) steps[step]! += usd;
    else other += usd;
  }
  return {
    steps: STEP_NAMES.map((step, index) => ({ step, usd: round(steps[index]!) })),
    other: round(other),
    total: round(steps.reduce((sum, usd) => sum + usd, other)),
  };
}

/**
 * The sessions whose cost belongs to a change, each with the stage it works
 * for: the change's tagged sessions (archived ones too: their cost was spent)
 * and the subagents they started, which count for their parent's stage (Apply
 * delegates its code to a developer subagent).
 */
export function changeCostSessions(all: SessionSummary[], change: string): Array<{ costUsd: number; stage: string | null }> {
  const byId = new Map(all.map((session) => [session.id, session]));
  const tagOf = (session: SessionSummary): SessionSummary['openspec'] | null => {
    let current: SessionSummary | undefined = session;
    for (let depth = 0; current && depth < 10; depth += 1) {
      if (current.openspec) return current.openspec;
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return null;
  };
  const out: Array<{ costUsd: number; stage: string | null }> = [];
  for (const session of all) {
    const tag = tagOf(session);
    if (tag?.change === change) out.push({ costUsd: session.costUsd, stage: tag.stage });
  }
  return out;
}
