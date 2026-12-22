import { describe, expect, it, vi } from 'vitest';

import { clearFeedbackDraft, feedbackWebIssue, EMPTY_FEEDBACK_DRAFT, FEEDBACK_STORAGE_KEY, readFeedbackDraft, saveFeedbackDraft, trySendFeedback, type DraftStorage } from './feedbackDraft';

function memoryStorage(initial: Record<string, string> = {}): DraftStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = value; },
    removeItem: (key) => { delete data[key]; },
  };
}

describe('the feedback draft in storage', () => {
  it('saves title, type and body and reads them back', () => {
    const storage = memoryStorage();
    saveFeedbackDraft(storage, { title: 'Add a shortcut', type: 'enhancement', body: 'Details here.' });
    expect(JSON.parse(storage.data[FEEDBACK_STORAGE_KEY])).toEqual({ title: 'Add a shortcut', type: 'enhancement', body: 'Details here.' });
    expect(readFeedbackDraft(storage)).toEqual({ title: 'Add a shortcut', type: 'enhancement', body: 'Details here.' });
  });

  it('removes the entry for an empty draft and on clear', () => {
    const storage = memoryStorage({ [FEEDBACK_STORAGE_KEY]: JSON.stringify({ title: 'T', type: 'bug', body: 'B' }) });
    saveFeedbackDraft(storage, { title: '  ', type: 'bug', body: '' });
    expect(storage.data[FEEDBACK_STORAGE_KEY]).toBeUndefined();
    saveFeedbackDraft(storage, { title: 'T', type: 'bug', body: 'B' });
    clearFeedbackDraft(storage);
    expect(storage.data[FEEDBACK_STORAGE_KEY]).toBeUndefined();
  });

  it('reads a missing, broken or odd value as the empty draft', () => {
    expect(readFeedbackDraft(memoryStorage())).toEqual(EMPTY_FEEDBACK_DRAFT);
    expect(readFeedbackDraft(memoryStorage({ [FEEDBACK_STORAGE_KEY]: '{not json' }))).toEqual(EMPTY_FEEDBACK_DRAFT);
    expect(readFeedbackDraft(memoryStorage({ [FEEDBACK_STORAGE_KEY]: '"just a string"' }))).toEqual(EMPTY_FEEDBACK_DRAFT);
    expect(readFeedbackDraft(memoryStorage({ [FEEDBACK_STORAGE_KEY]: JSON.stringify({ title: 7, type: 'question', body: null }) })))
      .toEqual({ title: '', type: 'bug', body: '' });
    expect(readFeedbackDraft(memoryStorage({ [FEEDBACK_STORAGE_KEY]: JSON.stringify({ title: 'x'.repeat(300), type: 'enhancement', body: 'b' }) })).title.length).toBe(200);
  });

  it('never throws when storage refuses a write', () => {
    const failing: DraftStorage = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('denied'); } };
    expect(() => saveFeedbackDraft(failing, { title: 'T', type: 'bug', body: 'B' })).not.toThrow();
    expect(() => clearFeedbackDraft(failing)).not.toThrow();
  });
});

describe('sending the feedback', () => {
  const draft = { title: 'Add a shortcut', type: 'enhancement' as const, body: 'It would be nice to have one.' };

  it('answers the issue on success and passes the draft as it is', async () => {
    const send = vi.fn(async () => ({ url: 'https://github.com/diogojesusdev/howlness/issues/7', number: 7, repo: 'diogojesusdev/howlness' }));
    const outcome = await trySendFeedback(draft, send);
    expect(send).toHaveBeenCalledWith(draft);
    expect(outcome).toEqual({ created: { url: 'https://github.com/diogojesusdev/howlness/issues/7', number: 7, repo: 'diogojesusdev/howlness' }, error: null });
  });

  it('answers the message of a failure instead of throwing, so the draft is kept for Try again', async () => {
    const outcome = await trySendFeedback(draft, async () => { throw new Error('HTTP 401: Bad credentials'); });
    expect(outcome).toEqual({ created: null, error: 'HTTP 401: Bad credentials' });
  });
});

describe('the issue page in the web browser', () => {
  it('carries the draft in the link', () => {
    const { url, copy } = feedbackWebIssue({ title: 'A & B', type: 'enhancement', body: 'Line 1\nLine 2' });
    const params = new URL(url).searchParams;
    expect([params.get('title'), params.get('body'), params.get('labels')]).toEqual(['A & B', 'Line 1\nLine 2', 'enhancement']);
    expect(copy).toBeNull();
  });

  it('hands a description too long for a link to the clipboard', () => {
    const body = 'x'.repeat(5000);
    const { url, copy } = feedbackWebIssue({ title: 'T', type: 'bug', body });
    expect(url.length).toBeLessThanOrEqual(2000);
    expect(copy).toBe(body);
  });
});
