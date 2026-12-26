import fs from 'node:fs';
import path from 'node:path';
import type { ChangeCost, ChangeCostSession, OpenSpecStep, SessionSummary } from '@howlness/protocol';
import { paths } from '../../paths.js';
import { readJson, writeJson } from '../../store.js';
import { STEP_NAMES, stepOfAction, type StageDef } from './stages.js';

/**
 * What a change cost, per step of the bar (Phase 4.7). The legacy tool's
 * `creditsByStep` added up Copilot credits; howlness adds up each session's
 * `costUsd` and, for Copilot sessions, the AI credits the CLI reported. A
 * session counts for the step of its stage; one of no stage (the change's
 * Workspace Master) counts as `other`.
 */

const round = (value: number) => Math.round(value * 10_000) / 10_000;
const TWO_DECIMALS = 100;
const roundCredits = (value: number) => Math.round(value * TWO_DECIMALS) / TWO_DECIMALS;
const SCOPE_ID = /^[A-Za-z0-9_-]+$/;

/** A costed item: a session, or a deleted or cleared session's kept cost. */
export interface CostedItem {
  costUsd: number;
  credits?: number | null;
  /** For the per-session breakdown: absent on a deleted or cleared session's kept cost. */
  id?: string;
  title?: string;
}

/** `stageOf(session)` is the stage a session runs, when known. */
export function creditsByStep<T extends CostedItem>(
  sessions: T[],
  stageOf: (session: T) => string | null | undefined,
  stages?: StageDef[],
): ChangeCost {
  const steps = STEP_NAMES.map(() => 0);
  const stepCredits = STEP_NAMES.map(() => 0);
  let other = 0;
  let otherCredits = 0;
  let sawCredits = false;
  const rows: ChangeCostSession[] = [];
  let removedUsd = 0;
  let removedCredits = 0;
  for (const session of sessions) {
    const usd = Number(session.costUsd) || 0;
    const credits = Number(session.credits) || 0;
    if (!(usd > 0) && !(credits > 0)) continue;
    if (credits > 0) sawCredits = true;
    const step = stepOfAction(stageOf(session), stages);
    if (session.id) rows.push({ id: session.id, title: session.title ?? '', stage: stageOf(session) ?? null, usd: round(usd), ...(credits > 0 ? { credits: roundCredits(credits) } : {}) });
    else {
      // Kept costs of deleted and cleared sessions come per stage: show them as one row
      removedUsd += usd;
      removedCredits += credits;
    }
    if (step >= 0) {
      steps[step]! += usd;
      stepCredits[step]! += credits;
    } else {
      other += usd;
      otherCredits += credits;
    }
  }
  return {
    steps: STEP_NAMES.map((step, index) => {
      const item: { step: OpenSpecStep; usd: number; credits?: number } = { step, usd: round(steps[index]!) };
      if (stepCredits[index]! > 0) item.credits = roundCredits(stepCredits[index]!);
      return item;
    }),
    other: round(other),
    total: round(steps.reduce((sum, usd) => sum + usd, other)),
    ...(sawCredits ? { credits: roundCredits(stepCredits.reduce((sum, value) => sum + value, otherCredits)) } : {}),
    sessions: [...rows, ...(removedUsd > 0 || removedCredits > 0 ? [{ title: 'Deleted sessions', stage: null, usd: round(removedUsd), ...(removedCredits > 0 ? { credits: roundCredits(removedCredits) } : {}), removed: true }] : [])].sort((a, b) => (b.credits ?? 0) - (a.credits ?? 0) || b.usd - a.usd),
  };
}

/**
 * The sessions whose cost belongs to a change, each with the stage it works
 * for: the change's tagged sessions (archived ones too: their cost was spent)
 * and the subagents they started, which count for their parent's stage (Apply
 * delegates its code to a developer subagent).
 */
export function changeCostSessions(all: SessionSummary[], change: string): Array<CostedItem & { stage: string | null }> {
  const byId = new Map(all.map((session) => [session.id, session]));
  const out: Array<CostedItem & { stage: string | null }> = [];
  for (const session of all) {
    const tag = tagOf(session, byId);
    if (tag?.change === change) out.push({ id: session.id, title: session.title, costUsd: session.costUsd, credits: session.credits || undefined, stage: tag.stage });
  }
  return out;
}

/** The OpenSpec tag of a session, or of its nearest tagged parent (a sub-agent counts for its parent's stage). */
function tagOf(session: SessionSummary, byId: Map<string, SessionSummary>): SessionSummary['openspec'] | null {
  let current: SessionSummary | undefined = session;
  for (let depth = 0; current && depth < 10; depth += 1) {
    if (current.openspec) return current.openspec;
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return null;
}

/** What a deleted or cleared session cost, for the change and stage it worked for; null when it belongs to no change or cost nothing. */
export function removedCostOf(removed: SessionSummary, all: SessionSummary[]): { change: string; stage: string | null; costUsd: number; credits?: number } | null {
  const costUsd = Number(removed.costUsd) || 0;
  const credits = Number(removed.credits) || 0;
  if (!(costUsd > 0) && !(credits > 0)) return null;
  const tag = tagOf(removed, new Map(all.map((session) => [session.id, session])));
  return tag ? { change: tag.change, stage: tag.stage, costUsd, ...(credits > 0 ? { credits } : {}) } : null;
}

/** Cost per scope, change and stage ('' = no stage), each entry `[usd, credits]`. */
type RemovedCostFile = Record<string, Record<string, [number, number]>>;

/**
 * The cost of the sessions the user deleted or whose history they cleared, kept
 * per change and stage so a change's total does not drop when those sessions'
 * own totals reset (the legacy tool kept the credits of removed sessions on the
 * same note). Stored apart from the sessions, in
 * `<dataDir>/openspec/removed-cost/<scopeId>.json`.
 */
export class RemovedCosts {
  #dir: () => string;
  #cache = new Map<string, RemovedCostFile>();

  constructor(options: { dir?: () => string } = {}) {
    this.#dir = options.dir ?? (() => path.join(paths.root(), 'openspec', 'removed-cost'));
  }

  #file(scopeId: string): string | null {
    return SCOPE_ID.test(scopeId) ? path.join(this.#dir(), `${scopeId}.json`) : null;
  }

  #read(scopeId: string): RemovedCostFile {
    const cached = this.#cache.get(scopeId);
    if (cached) return cached;
    const file = this.#file(scopeId);
    const raw = file ? readJson<unknown>(file, null) : null;
    const value: RemovedCostFile = {};
    if (raw && typeof raw === 'object') {
      for (const [change, stages] of Object.entries(raw as Record<string, unknown>)) {
        if (!stages || typeof stages !== 'object') continue;
        const clean: Record<string, [number, number]> = {};
        for (const [stage, entry] of Object.entries(stages as Record<string, unknown>)) {
          // An older file stored a bare number per stage: it was USD only.
          const [usd, credits] = Array.isArray(entry) ? [Number(entry[0]) || 0, Number(entry[1]) || 0] : [Number(entry) || 0, 0];
          if (usd > 0 || credits > 0) clean[stage] = [usd, credits];
        }
        if (Object.keys(clean).length) value[change] = clean;
      }
    }
    this.#cache.set(scopeId, value);
    return value;
  }

  /** Adds the cost of a session that is about to be deleted or cleared; the change it counts for, or null when it counts for none. */
  add(scopeId: string, removed: SessionSummary, all: SessionSummary[]): string | null {
    const file = this.#file(scopeId);
    const item = removedCostOf(removed, all);
    if (!file || !item) return null;
    const value = this.#read(scopeId);
    const stages = (value[item.change] ??= {});
    const key = item.stage ?? '';
    const [usd, credits] = stages[key] ?? [0, 0];
    stages[key] = [round(usd + item.costUsd), roundCredits(credits + (Number(item.credits) || 0))];
    writeJson(file, value);
    return item.change;
  }

  /** The deleted and cleared sessions' cost of a change, in the shape `creditsByStep` takes. */
  items(scopeId: string, change: string): Array<CostedItem & { stage: string | null }> {
    return Object.entries(this.#read(scopeId)[change] ?? {}).map(([stage, [costUsd, credits]]) => ({
      costUsd,
      credits: credits || undefined,
      stage: stage || null,
    }));
  }

  remove(scopeId: string): void {
    this.#cache.delete(scopeId);
    const file = this.#file(scopeId);
    if (file) fs.rmSync(file, { force: true });
  }
}
