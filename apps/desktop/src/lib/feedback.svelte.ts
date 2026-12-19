import type { FeedbackCreated, FeedbackDraft, FeedbackType } from '@howlness/protocol';
import { api } from './api';
import { clearFeedbackDraft, readFeedbackDraft, saveFeedbackDraft, trySendFeedback, type DraftStorage } from './feedbackDraft';

const browserStorage = (): DraftStorage | null => (typeof localStorage === 'undefined' ? null : localStorage);

/**
 * "Provide feedback": the dialog's open state, the draft and the send. The draft lives here, so closing and reopening
 * the dialog keeps it, and in localStorage, so a reload keeps it too; it is cleared only once the issue exists, so a
 * failed attempt keeps every word for Try again.
 */
export class FeedbackStore {
  open = $state(false);
  title = $state('');
  type = $state<FeedbackType>('bug');
  body = $state('');
  sending = $state(false);
  /** Why the last attempt failed; the draft is untouched. */
  error = $state<string | null>(null);
  /** The issue once it exists: the dialog shows its link instead of the form. */
  created = $state<FeedbackCreated | null>(null);

  constructor() {
    const storage = browserStorage();
    if (!storage) return;
    const draft = readFeedbackDraft(storage);
    this.title = draft.title;
    this.type = draft.type;
    this.body = draft.body;
  }

  get draft(): FeedbackDraft {
    return { title: this.title, type: this.type, body: this.body };
  }

  show(): void {
    this.error = null;
    this.created = null;
    this.open = true;
  }

  /** Closes the dialog (and the issue's done step), keeping the draft for next time. */
  close(): void {
    this.open = false;
    this.created = null;
    this.remember();
  }

  /** Writes the draft to localStorage: on every change and when the dialog closes. */
  remember(): void {
    const storage = browserStorage();
    if (storage) saveFeedbackDraft(storage, this.draft);
  }

  async submit(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    this.error = null;
    const outcome = await trySendFeedback(this.draft, (draft) => api.post<FeedbackCreated>('/api/feedback', draft));
    this.sending = false;
    if (outcome.created) {
      // Only an issue that exists clears the draft; a failed attempt keeps it for Try again.
      this.created = outcome.created;
      this.title = '';
      this.type = 'bug';
      this.body = '';
      const storage = browserStorage();
      if (storage) clearFeedbackDraft(storage);
    } else {
      this.error = outcome.error;
    }
  }
}

export const feedback = new FeedbackStore();
