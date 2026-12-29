import type { CheckCounts, CheckRunTimelineItem, CheckStatus, Preset } from '@howlness/protocol';

/** How a parallel checks run (`run_checks`, ADR-0090) is drawn: its card, the Checks strip and the hand-off. */

export type CheckRunItem = CheckRunTimelineItem;

export const CHECK_RUN_STATES: Record<CheckRunItem['state'], { text: string; tone: string }> = {
  running: { text: 'Running', tone: 'info' },
  done: { text: 'Done', tone: 'ok' },
  failed: { text: 'Failed', tone: 'err' },
  stopped: { text: 'Stopped', tone: 'warn' },
  interrupted: { text: 'Interrupted', tone: 'warn' },
};

/** The chip tone of what one check concluded: nothing to fix is green, something to fix amber, could not run red. */
export const CHECK_STATUS_TONE: Record<CheckStatus, string> = { pass: 'ok', findings: 'warn', fail: 'err', unknown: '', error: 'err', stopped: 'warn' };

/** `2 high · 1 low`; '' when nothing was found (or the counts are unknown). */
export function countsText(counts: CheckCounts | null | undefined): string {
  if (!counts) return '';
  return (['high', 'medium', 'low'] as const).filter((level) => counts[level] > 0).map((level) => `${counts[level]} ${level}`).join(' · ');
}

/** The read-only persona the checks themselves run as: it can change nothing, so it is never offered for the fixes. */
const CHECKER = 'checker';
const DEVELOPER = 'developer';

/** The personas a report can be handed to: the visible ones that may change code, the developer first. */
export function handoffPersonas(presets: readonly Preset[]): Preset[] {
  const shown = presets.filter((preset) => !preset.hidden && preset.id !== CHECKER);
  return [...shown.filter((preset) => preset.id === DEVELOPER), ...shown.filter((preset) => preset.id !== DEVELOPER)];
}
