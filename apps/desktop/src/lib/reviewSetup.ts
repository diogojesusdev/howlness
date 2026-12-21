import type { IconName } from './icons';

/** How a review from the setup dialog runs: a full single or deep review, or only the affected items. */
export type ReviewStrategy = 'affected' | 'single' | 'complex';

export interface ReviewButtonInput {
  /** Findings, drafts and posted comments whose file changed since they were written. */
  affected: number;
  /** How many of those point at lines a later commit edited. */
  invalidated: number;
  /** The pull request head is not the commit the newest completed review looked at. */
  moved: boolean;
  reviewedSha?: string | null;
  headSha?: string | null;
}

export interface ReviewButtonState {
  /** The button's caption in the steps row and the AI review panel. */
  label: string;
  icon: IconName;
  /** `warn` when the pull request moved on or items are affected. */
  tone: 'normal' | 'warn';
  /** Hover text saying what the button does and why it is flagged. */
  title: string;
  /** Whether the setup dialog offers the targeted "Re-review affected (N)" strategy. */
  showAffectedStrategy: boolean;
}

export const shortSha = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : '?');
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The dialog option (and the flagged button) for the targeted re-review. */
export const affectedStrategyLabel = (affected: number) => `Re-review affected (${affected})`;

/** The dialog's explanation of the targeted re-review. */
export function affectedStrategyDescription(affected: number, invalidated: number): string {
  const edited = invalidated > 0 ? ` (${invalidated} code changed)` : '';
  return `One reviewer looks again at only the ${count(affected, 'affected item')}, at the current head${edited}. Keeps the rest of the review.`;
}

/** What the AI code review button says and looks like, and whether the dialog offers the affected strategy. */
export function reviewButtonState(input: ReviewButtonInput): ReviewButtonState {
  const { affected, invalidated, moved } = input;
  const reviewed = shortSha(input.reviewedSha);
  const head = shortSha(input.headSha);
  if (affected > 0) {
    const why = moved ? `The pull request moved on (${reviewed} → ${head}). ` : '';
    const edited = invalidated > 0 ? ` (${invalidated} code changed)` : '';
    return {
      label: affectedStrategyLabel(affected),
      icon: 'triangle-alert',
      tone: 'warn',
      title: `${why}${affected === 1 ? '1 item is' : `${count(affected, 'item')} are`} affected${edited}. Choose how to re-review them at the current head.`,
      showAffectedStrategy: true,
    };
  }
  if (moved) {
    return {
      label: `Updated ${reviewed} → ${head}`,
      icon: 'triangle-alert',
      tone: 'warn',
      title: `The pull request has new commits since its last AI review (${reviewed} → ${head}). Start an AI code review of the current head.`,
      showAffectedStrategy: false,
    };
  }
  return {
    label: 'AI code review',
    icon: 'scan-search',
    tone: 'normal',
    title: 'Start an AI code review: choose depth, persona, model and effort',
    showAffectedStrategy: false,
  };
}

/** The strategy a dialog opens on: the targeted re-review when items are affected. */
export function initialReviewStrategy(affected: number, previous: ReviewStrategy): ReviewStrategy {
  if (affected > 0) return 'affected';
  return previous === 'affected' ? 'single' : previous;
}

/** The strategy that actually runs: the affected option cannot run when nothing is affected. */
export function effectiveReviewStrategy(chosen: ReviewStrategy, affected: number): ReviewStrategy {
  return chosen === 'affected' && affected === 0 ? 'single' : chosen;
}

/** The setup dialog's submit label, saying whether it is a full review or a targeted re-review. */
export function reviewSubmitLabel(strategy: ReviewStrategy, affected: number): string {
  return strategy === 'affected' ? affectedStrategyLabel(affected) : 'Start review';
}
