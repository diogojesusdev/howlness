import { describe, expect, it } from 'vitest';
import type { Question, SessionSummary } from '@howlness/protocol';
import { canAnswerHere, openAsk } from './boardAnswer';

const question = (id: string, over: Partial<Question> = {}): Question => ({ id, question: id, choices: [], ...over } as Question);
const asking = (over: Partial<SessionSummary> = {}) => ({ group: 'needs' as const, session: { id: 's', hasQuestions: true, ...over } as SessionSummary });

describe('answering from All changes', () => {
  it('offers it for a question of a session that is not on screen', () => {
    expect(canAnswerHere(asking(), null)).toBe(true);
    expect(canAnswerHere(asking(), 's')).toBe(false);
  });

  it('offers it for a permission too, and leaves a failed session to its own chat', () => {
    expect(canAnswerHere(asking({ hasQuestions: false, awaitsApproval: true }), null)).toBe(true);
    expect(canAnswerHere(asking({ hasQuestions: false }), null)).toBe(false);
  });

  it('takes the newest open question, with its whole batch in order', () => {
    expect(openAsk([question('old', { answeredAt: 'x' }), question('now')])?.map((item) => item.id)).toEqual(['now']);
    const batch = [question('b', { batchId: 'n', batchIndex: 2 }), question('a', { batchId: 'n', batchIndex: 1 })];
    expect(openAsk([question('old', { answeredAt: 'x' }), ...batch])?.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('finds nothing when every question is settled', () => {
    expect(openAsk([question('a', { answeredAt: 'x' }), question('b', { dismissedAt: 'x' })])).toBeNull();
  });
});
