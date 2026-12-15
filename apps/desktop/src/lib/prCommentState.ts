/** View preferences belong to a checkout and PR, not to the comment's display number. */
const keyOf = (target: string) => `howlness.prComments.folded.${target}`;
export type CommentFolds = Record<string, boolean>;

export function readCommentFolds(target: string): CommentFolds {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(keyOf(target)) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, folded]) => typeof folded === 'boolean'));
  } catch {
    return {};
  }
}

export function writeCommentFolds(target: string, folds: CommentFolds): void {
  try {
    localStorage.setItem(keyOf(target), JSON.stringify(folds));
  } catch {
    // As with panel sizes, unavailable browser storage keeps the view in memory only.
  }
}
