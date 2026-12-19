import { HOWLNESS_REPO } from './releases.js';

/** The kind of issue the "Provide feedback" dialog opens; each maps to the GitHub label of the same meaning. */
export type FeedbackType = 'bug' | 'enhancement';

/** What the user typed in the feedback dialog (kept as a draft until the issue exists). */
export interface FeedbackDraft {
  title: string;
  type: FeedbackType;
  body: string;
}

/** Whether the feedback button can work on this machine: opening the issue needs `gh`, installed and runnable. */
export interface FeedbackAvailability {
  available: boolean;
  /** Why it is off, or null when it is available. */
  reason: string | null;
  /** The repository issues are opened in (`owner/name`). */
  repo: string;
}

/** What `POST /api/feedback` answers after it opened the issue. */
export interface FeedbackCreated {
  url: string;
  number: number;
  repo: string;
}

export const FEEDBACK_REPO = HOWLNESS_REPO;
export const FEEDBACK_LABELS: Record<FeedbackType, string> = { bug: 'bug', enhancement: 'enhancement' };
export const FEEDBACK_TITLE_MAX = 200;
export const FEEDBACK_BODY_MAX = 20000;
