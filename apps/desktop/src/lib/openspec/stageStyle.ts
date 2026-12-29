import type { IconName } from '../icons';

/**
 * How a stage looks wherever a session of it is listed: the coloured tag
 * (`.ws-stage-tag.stage-…` in theme/workspace.css, the same colours as the legacy tool
 * Workstation's) and its icon.
 */

/**
 * What a user reads for a stage: its stored name, except where the action says more than the stage does. The
 * `Summary` stage keeps that short name for the tags and settings saved with it; as an action it writes the summary
 * a person reads, so its button and the draft it opens say so.
 */
const ACTION_LABELS: Record<string, string> = { Summary: 'Generate Human Summary' };

export const stageActionLabel = (name: string): string => ACTION_LABELS[name] ?? name;

/** The session that runs the picked checks side by side (`CHECKS_STAGE` in the engine's stages.ts, ADR-0090). */
export const CHECKS_STAGE_NAME = 'Checks';

/** `Code review` → `stage-code-review`. */
export const stageClass = (name: string): string => `stage-${name.toLowerCase().replace(/\s+/g, '-')}`;

/**
 * The official OpenSpec stages: the ones the OpenSpec CLI itself runs (in the engine's STAGES these are the defs whose
 * skill is an `openspec-…` one). Only these get the filled stage chip; every other stage (the built-in checks,
 * environments, Runbook, Summary, PR triage and custom stages) is an outline chip in its own colour. Change this one
 * list to move a stage between the two.
 */
export const OPENSPEC_STAGES = ['Propose', 'Review', 'Apply', 'Update change', 'Sync', 'Archive'];
export const isOpenSpecStage = (name: string | null | undefined): boolean => !!name && OPENSPEC_STAGES.includes(name);

/** The classes that paint a stage's chip: its colour class, plus the filled chip for an official OpenSpec stage. */
export const stageChipClass = (name: string): string => `${stageClass(name)}${isOpenSpecStage(name) ? ' stage-chip-filled' : ''}`;

/**
 * The one stage icon map: each stage the app knows has its own glyph from the app's icon vocabulary, so a stage reads
 * the same in the rail tag, the launched rows, the Checks strip and the step menu, and no two stages look alike.
 */
export const STAGE_ICONS: Record<string, IconName> = {
  Propose: 'file-text',
  Review: 'eye',
  'Open PR': 'git-pull-request',
  Apply: 'code',
  'Update change': 'pencil',
  'E2E Validation': 'flask',
  'Code review': 'scan-search',
  'Code quality': 'wrench',
  'Code security': 'shield-alert',
  /** The session that runs the picked checks in parallel and writes their combined report. */
  [CHECKS_STAGE_NAME]: 'shield-check',
  SonarQube: 'activity',
  'Local env': 'laptop',
  'K8s env': 'globe',
  Runbook: 'terminal',
  'PR triage': 'list-checks',
  Summary: 'sparkles',
  Sync: 'rotate-cw',
  Archive: 'archive',
};

/** A custom or unknown stage still gets one quiet glyph of its own, never a blank tag or a crash. */
export const FALLBACK_STAGE_ICON: IconName = 'workflow';

/** A stage's glyph: its own for a stage the app knows, the fallback for a custom one, null when there is no stage. */
export const stageIconName = (name: string | null | undefined): IconName | null => (name ? STAGE_ICONS[name] ?? FALLBACK_STAGE_ICON : null);

/**
 * Stages whose session is a job: it runs on its own and leaves a result (a
 * PR, a review, a report), so the list shows it as one line instead of a
 * conversation to follow.
 */
export const JOB_STAGES = ['Open PR', 'E2E Validation', 'Code review', 'Code quality', 'Code security', CHECKS_STAGE_NAME, 'SonarQube', 'Local env'];
export const isJobStage = (stage: string | null | undefined): boolean => !!stage && JOB_STAGES.includes(stage);

/** 1 → `1st`, 12 → `12th`, 23 → `23rd`. */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}
