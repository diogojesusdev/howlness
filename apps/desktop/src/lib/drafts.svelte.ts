import type { AttachmentRef } from '@howlness/protocol';
import { uploadAttachments } from './attachments';

export class InputDraft {
  text = $state('');
  attachments = $state<AttachmentRef[]>([]);
  quotes = $state<string[]>([]);
  choice = $state<number | null>(null);
  uploading = $state(false);
  uploadNote = $state('');
  private uploads: Promise<void> = Promise.resolve();
  private pendingUploads = 0;

  addFiles(files: FileList | File[] | null): Promise<void> {
    if (!files) return this.uploads;
    const incoming = [...files];
    this.pendingUploads += 1;
    this.uploading = true;
    const upload = async () => {
      try {
        const result = await uploadAttachments(incoming, this.attachments);
        this.attachments = result.attachments;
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
    this.choice = null;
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
