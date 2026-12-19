import { orchestrationPattern, type ApproachEvalResult, type ApproachPatternId, type ApproachRunResult, type TimelineItem } from '@howlness/protocol';

/** Pure presentation helpers for the native orchestration run card (`ApproachRunCard.svelte`). */
export type ApproachRunItem = Extract<TimelineItem, { kind: 'approach-run' }>;

export const APPROACH_STATES: Record<ApproachRunItem['state'], { text: string; tone: string }> = {
  running: { text: 'Running', tone: 'info' },
  done: { text: 'Done', tone: 'ok' },
  failed: { text: 'Failed', tone: 'err' },
  stopped: { text: 'Stopped', tone: 'warn' },
  interrupted: { text: 'Interrupted', tone: 'warn' },
  attention: { text: 'Needs attention', tone: 'warn' },
};

const EVAL_TONES: Record<string, string> = { passed: 'ok', failed: 'err', timeout: 'warn', error: 'err', stopped: 'warn' };
const EVAL_LABELS: Record<string, string> = { passed: 'Eval passed', failed: 'Eval failed', timeout: 'Eval timed out', error: 'Eval error', stopped: 'Eval stopped' };
const GUARD_LABELS: Record<string, string> = {
  tie: 'Tie between attempts',
  'none-passed': 'No attempt passed',
  'participant-failed': 'A participant failed',
  'eval-unreliable': 'Eval timeout or error',
  'base-changed': 'Base changed during the run',
  conflict: 'Lane conflict',
  'apply-failed': 'Apply failed',
  stopped: 'Stopped before applying',
};

const VERDICT_TONES: Record<string, string> = { APPROVE: 'ok', APPROVE_WITH_CHANGES: 'warn', REVISE: 'err' };
const SEVERITY_TONES: Record<string, string> = { high: 'err', medium: 'warn', low: 'info' };

/** The card heading: the catalog's title for the pattern, or the raw id when the catalog does not know it. */
export function approachRunTitle(pattern: ApproachPatternId | string): string {
  return orchestrationPattern(pattern)?.title ?? String(pattern ?? 'Approach run');
}

/** Chip tone for a verifier verdict (`APPROVE` ok, `APPROVE_WITH_CHANGES` warn, `REVISE` err, UNKNOWN neutral). */
export function verdictTone(verdict: ApproachRunResult['verdict'] | null | undefined): string {
  return verdict ? VERDICT_TONES[verdict] ?? '' : '';
}

/** Chip tone for a finding severity (high err, medium warn, low info, unknown neutral). */
export function severityTone(severity: string | null | undefined): string {
  return severity ? SEVERITY_TONES[severity] ?? '' : '';
}

/** Whether a pattern runs attempts/lanes in isolated worktrees (`best-of-n`, `parallel-lanes`). */
export function isWorktreePattern(pattern: ApproachPatternId | string): boolean {
  return pattern === 'best-of-n' || pattern === 'parallel-lanes';
}

/** Chip tone for an attempt's eval result (passed ok, failed err, timeout/stopped warn, error err). */
export function evalTone(status: string | null | undefined): string {
  return status ? EVAL_TONES[status] ?? '' : '';
}

/** Short label for an eval result (`Eval passed`, `Eval timed out`…). */
export function evalLabel(status: string | null | undefined): string {
  return status ? EVAL_LABELS[status] ?? String(status) : '';
}

/** Short label for the guard that blocked auto-apply (`Tie between attempts`, `Lane conflict`…). */
export function guardLabel(code: string | null | undefined): string {
  return code ? GUARD_LABELS[code] ?? String(code) : '';
}

/** One-line excerpt of an eval's output for the card row (the full output stays in the tooltip). */
export function evalExcerpt(evaluated: ApproachEvalResult | null | undefined, max = 120): string {
  if (!evaluated?.output) return '';
  const flat = evaluated.output.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
