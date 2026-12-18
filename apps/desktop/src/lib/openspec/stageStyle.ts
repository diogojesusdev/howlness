import type { IconName } from '../icons';

/**
 * How a stage looks wherever a session of it is listed: the coloured tag
 * (`.ws-stage-tag.stage-…` in theme/workspace.css, the same colours as MAI
 * Workstation's) and the icon some stages carry.
 */

/**
 * What a user reads for a stage: its stored name, except where the action says more than the stage does. The
 * `Summary` stage keeps that short name for the tags and settings saved with it; as an action it writes the summary
 * a person reads, so its button and the draft it opens say so.
 */
const ACTION_LABELS: Record<string, string> = { Summary: 'Generate Human Summary' };

export const stageActionLabel = (name: string): string => ACTION_LABELS[name] ?? name;

/** The merged check of Code quality + Code review (`MERGED_CHECK` in the engine's stages.ts). It differs from the Code review stage by capital letter only. */
export const MERGED_CHECK_NAME = 'Code Review';

/** `Code review` → `stage-code-review`; the merged check gets its own class so it never takes the Code review stage's colours. */
export const stageClass = (name: string): string => (name === MERGED_CHECK_NAME ? 'stage-code-review-merged' : `stage-${name.toLowerCase().replace(/\s+/g, '-')}`);

const ICONS: Record<string, string> = {
  'Open PR': '🔀',
  'E2E Validation': '🧪',
  'Code review': '🔍',
  'Code quality': '✨',
  /** The merged check of both code checks (`checks.ts`'s `MERGED_CHECK`): the fixer, then the verdict. */
  [MERGED_CHECK_NAME]: '🔍✨',
  SonarQube: '📡',
  'Local env': '🧪',
};

export const stageIcon = (name: string | null | undefined): string | null => (name ? ICONS[name] ?? null : null);

/**
 * The app's own glyph (an `Icon` name) for a stage the UI draws with one instead of an emoji, so it looks like the
 * sparkles the rest of the app shows for AI work.
 */
const ICON_NAMES: Partial<Record<string, IconName>> = { Summary: 'sparkles' };

export const stageIconName = (name: string | null | undefined): IconName | null => (name ? ICON_NAMES[name] ?? null : null);

/**
 * Stages whose session is a job: it runs on its own and leaves a result (a
 * PR, a review, a report), so the list shows it as one line instead of a
 * conversation to follow.
 */
export const JOB_STAGES = ['Open PR', 'E2E Validation', 'Code review', 'Code quality', 'SonarQube', 'Local env'];
export const isJobStage = (stage: string | null | undefined): boolean => !!stage && JOB_STAGES.includes(stage);

/** 1 → `1st`, 12 → `12th`, 23 → `23rd`. */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}
