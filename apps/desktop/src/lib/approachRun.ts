import { orchestrationPattern, type ApproachPatternId, type ApproachRunResult, type TimelineItem } from '@howlness/protocol';

/** Pure presentation helpers for the native orchestration run card (`ApproachRunCard.svelte`). */
export type ApproachRunItem = Extract<TimelineItem, { kind: 'approach-run' }>;

export const APPROACH_STATES: Record<ApproachRunItem['state'], { text: string; tone: string }> = {
  running: { text: 'Running', tone: 'info' },
  done: { text: 'Done', tone: 'ok' },
  failed: { text: 'Failed', tone: 'err' },
  stopped: { text: 'Stopped', tone: 'warn' },
  interrupted: { text: 'Interrupted', tone: 'warn' },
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
