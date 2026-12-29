import type { AttachmentRef, MessageQuote } from '@howlness/protocol';
import type { ApiClient } from './api';
import { uploadAttachments } from './attachments';

export class InputDraft {
  text = $state('');
  attachments = $state<AttachmentRef[]>([]);
  /** The strip above the composer: each quote with the user's note on it, in the order they were added. */
  quotes = $state<MessageQuote[]>([]);
  /** Indexes of the choices the user ticked (a single-answer question holds at most one). */
  picks = $state<number[]>([]);
  /** Choices the user reworded inline, by index: the reworded text is the answer, the agent's wording is untouched. */
  edits = $state<Record<number, string>>({});
  /** The engine's saved copy came back into this draft once: clearing the draft must not bring it back. */
  restored = false;
  uploading = $state(false);
  uploadNote = $state('');
  private uploads: Promise<void> = Promise.resolve();
  private pendingUploads = 0;
  /** Numbers handed out to this draft's attachments while no session exists to number them. */
  private localNumber = 0;

  /**
   * Uploads the files. With `sessionId` the engine numbers each in that session; a draft for a session not started
   * yet numbers them itself, 1, 2, … (the engine keeps those numbers when the session is created).
   */
  addFiles(files: FileList | File[] | null, options: { sessionId?: string | null; onEach?: (index: number, attachment: AttachmentRef | null) => void; api?: ApiClient } = {}): Promise<void> {
    if (!files) return this.uploads;
    const incoming = [...files];
    this.pendingUploads += 1;
    this.uploading = true;
    const upload = async () => {
      try {
        const result = await uploadAttachments(incoming, this.attachments, {
          sessionId: options.sessionId,
          api: options.api,
          onEach: (index, attachment) => {
            if (attachment && !options.sessionId && !attachment.number) {
              this.localNumber = Math.max(this.localNumber, ...this.attachments.map((item) => item.number ?? 0)) + 1;
              attachment.number = this.localNumber;
            }
            // Each file is in the draft as soon as it is up, so its chip in the text can resolve it.
            if (attachment) this.attachments = [...this.attachments, attachment];
            options.onEach?.(index, attachment);
          },
        });
        this.uploadNote = result.rejected.join(' · ');
      } finally {
        this.pendingUploads -= 1;
        this.uploading = this.pendingUploads > 0;
      }
    };
    this.uploads = this.uploads.then(upload, upload);
    return this.uploads;
  }

  clear(): void {
    this.text = '';
    this.attachments = [];
    this.quotes = [];
    this.picks = [];
    this.edits = {};
    this.uploadNote = '';
  }
}

const messages = new Map<string, InputDraft>();
const answers = new Map<string, InputDraft>();

/**
 * Where the user is in a question batch (one ask_user call). It lives here, like the answer
 * drafts, so opening another session and coming back does not send the wizard back to question 1.
 */
export class QuestionWizard {
  step = $state(0);
}

const wizards = new Map<string, QuestionWizard>();

export function messageDraft(sessionId: string | null, scopeId: string | null): InputDraft {
  const key = sessionId ? `session:${sessionId}` : `new:${scopeId ?? ''}`;
  let draft = messages.get(key);
  if (!draft) {
    draft = new InputDraft();
    messages.set(key, draft);
  }
  return draft;
}

export function answerDraft(sessionId: string, questionId: string): InputDraft {
  const key = JSON.stringify([sessionId, questionId]);
  let draft = answers.get(key);
  if (!draft) {
    draft = new InputDraft();
    answers.set(key, draft);
  }
  return draft;
}

/** The wizard position of one question batch; `batchKey` is its batchId, or the lone question's id. */
export function questionWizard(sessionId: string, batchKey: string): QuestionWizard {
  const key = JSON.stringify([sessionId, batchKey]);
  let wizard = wizards.get(key);
  if (!wizard) {
    wizard = new QuestionWizard();
    wizards.set(key, wizard);
  }
  return wizard;
}
