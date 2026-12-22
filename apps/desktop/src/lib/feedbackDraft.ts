/**
 * The feedback dialog's draft as it is kept in localStorage, pure so the round trip is unit-tested without a browser.
 * Anything saved under the key that is not a usable draft reads back as the empty draft: a bad value never stops the
 * dialog from opening.
 */
import { FEEDBACK_BODY_MAX, FEEDBACK_LABELS, FEEDBACK_REPO, FEEDBACK_TITLE_MAX, type FeedbackCreated, type FeedbackDraft, type FeedbackType } from '@howlness/protocol';

export const FEEDBACK_STORAGE_KEY = 'howlness.feedback.draft';

export const EMPTY_FEEDBACK_DRAFT: FeedbackDraft = { title: '', type: 'bug', body: '' };

/** The part of localStorage the draft needs (a plain object in tests). */
export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const empty = (): FeedbackDraft => ({ ...EMPTY_FEEDBACK_DRAFT });

export function readFeedbackDraft(storage: Pick<DraftStorage, 'getItem'>): FeedbackDraft {
  try {
    const raw = storage.getItem(FEEDBACK_STORAGE_KEY);
    if (!raw) return empty();
    const saved = JSON.parse(raw) as Partial<FeedbackDraft> | null;
    if (!saved || typeof saved !== 'object') return empty();
    const type: FeedbackType = saved.type === 'enhancement' ? 'enhancement' : 'bug';
    const title = typeof saved.title === 'string' ? saved.title.slice(0, FEEDBACK_TITLE_MAX) : '';
    const body = typeof saved.body === 'string' ? saved.body.slice(0, FEEDBACK_BODY_MAX) : '';
    return { title, type, body };
  } catch {
    return empty();
  }
}

/** Saves the draft; an empty one removes the entry instead of keeping a blank record. Never throws (quota, privacy mode). */
export function saveFeedbackDraft(storage: Pick<DraftStorage, 'setItem' | 'removeItem'>, draft: FeedbackDraft): void {
  try {
    if (!draft.title.trim() && !draft.body.trim()) {
      storage.removeItem(FEEDBACK_STORAGE_KEY);
      return;
    }
    storage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify({ title: draft.title, type: draft.type, body: draft.body }));
  } catch {
    // The draft still lives in the module state, so the dialog keeps it for as long as the app is open.
  }
}

/**
 * One attempt to open the issue. The message of a failure is whatever the engine (or the network) said, kept as it is
 * for Try again; it never throws, so a failed send leaves the draft standing.
 */
export async function trySendFeedback(draft: FeedbackDraft, send: (draft: FeedbackDraft) => Promise<FeedbackCreated>): Promise<{ created: FeedbackCreated | null; error: string | null }> {
  try {
    const created = await send({ title: draft.title, type: draft.type, body: draft.body });
    return { created, error: null };
  } catch (error) {
    return { created: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Windows refuses to open a longer link in the browser. */
const WEB_URL_MAX = 2000;
const PASTE_HERE = 'The description is on your clipboard: paste it here.';

/**
 * GitHub's new-issue page filled in with the draft, for a computer without `gh`. A description too long for a link is
 * left out, and `copy` is then the text to put on the clipboard.
 */
export function feedbackWebIssue(draft: FeedbackDraft): { url: string; copy: string | null } {
  const link = (body: string) => `https://github.com/${FEEDBACK_REPO}/issues/new?${new URLSearchParams({ title: draft.title.trim(), body, labels: FEEDBACK_LABELS[draft.type] })}`;
  const url = link(draft.body.trim());
  return url.length <= WEB_URL_MAX ? { url, copy: null } : { url: link(PASTE_HERE), copy: draft.body.trim() };
}

export function clearFeedbackDraft(storage: Pick<DraftStorage, 'removeItem'>): void {
  try {
    storage.removeItem(FEEDBACK_STORAGE_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}
