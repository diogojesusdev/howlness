import type { PrCommentItem } from '@howlness/protocol';
import { isAddressedComment, sortComments } from '../sourceControl';

export type CommentGroupKey = 'open' | 'addressed' | 'handled' | 'resolved';

export interface CommentGroup {
  key: CommentGroupKey;
  title: string;
  hint: string;
  list: PrCommentItem[];
  /** Whether the comments can be picked for triage (an addressed comment cannot). */
  pickable: boolean;
}

/** Groups a pull request's comments once each, in the order the modal shows them: open, addressed, handled, resolved. */
export function commentGroups(items: PrCommentItem[], triage = false): CommentGroup[] {
  const sorted = sortComments(items);
  const resolved = sorted.filter((item) => item.resolved);
  const addressed = sorted.filter((item) => !item.resolved && isAddressedComment(item));
  const handled = sorted.filter((item) => !item.resolved && !isAddressedComment(item) && !!item.handledBy);
  const open = sorted.filter((item) => !item.resolved && !isAddressedComment(item) && !item.handledBy);
  const groups: CommentGroup[] = [
    { key: 'open', title: 'Open', hint: 'not answered yet', list: open, pickable: true },
    { key: 'addressed', title: 'Addressed', hint: 'marked as addressed, no longer open', list: addressed, pickable: false },
    { key: 'handled', title: 'Handled', hint: 'answered, dismissed or written by the author', list: handled, pickable: true },
    { key: 'resolved', title: 'Resolved', hint: 'closed on GitHub', list: resolved, pickable: true },
  ];
  return triage ? groups.filter((group) => group.key !== 'resolved') : groups;
}
