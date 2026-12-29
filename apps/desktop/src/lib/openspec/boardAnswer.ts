import type { Question } from '@howlness/protocol';
import type { BoardRow } from './board';

/**
 * Whether a row can offer to answer in place: a session asks the user a question or for a permission, and it is not the one on
 * screen, whose card is already there. The permission card shows the whole change, so it can be decided from here.
 */
export const canAnswerHere = (row: Pick<BoardRow, 'group' | 'session'>, onScreen: string | null): boolean =>
  row.group === 'needs' && (!!row.session?.hasQuestions || !!row.session?.awaitsApproval) && row.session?.id !== onScreen;

/** The questions a session waits on, as one call: the newest open one with the rest of its batch, in order. Null when none is open. */
export function openAsk(questions: Question[]): Question[] | null {
  const newest = [...questions].reverse().find((question) => !question.answeredAt && !question.dismissedAt);
  if (!newest) return null;
  if (!newest.batchId) return [newest];
  return questions.filter((question) => question.batchId === newest.batchId).sort((a, b) => (a.batchIndex ?? 1) - (b.batchIndex ?? 1));
}
