/**
 * How a stage looks wherever a session of it is listed: the coloured tag
 * (`.ws-stage-tag.stage-…` in theme/workspace.css, the same colours as MAI
 * Workstation's) and the icon some stages carry.
 */

/** The merged check of Code quality + Code review (`MERGED_CHECK` in the engine's stages.ts). It differs from the Code review stage by capital letter only. */
export const MERGED_CHECK_NAME = 'Code Review';

/** `Code review` → `stage-code-review`; the merged check gets its own class so it never takes the Code review stage's colours. */
export const stageClass = (name: string): string => (name === MERGED_CHECK_NAME ? 'stage-code-review-merged' : `stage-${name.toLowerCase().replace(/\s+/g, '-')}`);

const ICONS: Record<string, string> = {
  'Open PR': '🔀',
  'Code review': '🔍',
  'Code quality': '✨',
  /** The merged check of both code checks (`checks.ts`'s `MERGED_CHECK`): the fixer, then the verdict. */
  [MERGED_CHECK_NAME]: '🔍✨',
  SonarQube: '📡',
  'Local env': '🧪',
};

export const stageIcon = (name: string | null | undefined): string | null => (name ? ICONS[name] ?? null : null);

/**
 * Stages whose session is a job: it runs on its own and leaves a result (a
 * PR, a review, a report), so the list shows it as one line instead of a
 * conversation to follow.
 */
export const JOB_STAGES = ['Open PR', 'Code review', 'Code quality', 'SonarQube', 'Local env'];
export const isJobStage = (stage: string | null | undefined): boolean => !!stage && JOB_STAGES.includes(stage);

/** 1 → `1st`, 12 → `12th`, 23 → `23rd`. */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}
