import type { AddressedVerdict, PrCommentItem } from '@howlness/protocol';

/** A comment the user or the addressed check marked as addressed: it is handled, not open. */
export const isAddressedComment = (item: Pick<PrCommentItem, 'addressed'>): boolean => item.addressed?.status === 'addressed';

/** Whether a GitHub review comment still counts as open: not handled on GitHub and not marked addressed. */
export const isOpenComment = (item: Pick<PrCommentItem, 'handledBy' | 'addressed'>): boolean => !item.handledBy && !isAddressedComment(item);

/** The keys a comment's mark may be stored under: its REST id (shared with a review's threads) first, else its GraphQL id. */
export function commentMarkKeys(item: { id: string; commentId?: number | null }): string[] {
  const keys = [item.commentId !== null && item.commentId !== undefined ? String(item.commentId) : '', item.id].filter(Boolean);
  return [...new Set(keys)];
}

/** The stored mark for one comment, looked up under any of its keys. */
export function commentMark(marks: Record<string, AddressedVerdict>, item: { id: string; commentId?: number | null }): AddressedVerdict | null {
  for (const key of commentMarkKeys(item)) if (marks[key]) return marks[key]!;
  return null;
}

/** Puts the stored marks onto the comments GitHub returned. */
export function withCommentMarks(items: PrCommentItem[], marks: Record<string, AddressedVerdict>): PrCommentItem[] {
  return items.map((item) => ({ ...item, addressed: commentMark(marks, item) ?? item.addressed ?? null }));
}
