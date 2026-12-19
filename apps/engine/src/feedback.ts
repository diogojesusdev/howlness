/**
 * "Provide feedback": opens a GitHub issue in howlness's own repository with the user's title, type and description,
 * through the GitHub CLI the user is already signed in to (`gh issue create`). Only shown when `gh` is installed.
 */
import {
  FEEDBACK_BODY_MAX, FEEDBACK_LABELS, FEEDBACK_REPO, FEEDBACK_TITLE_MAX,
  type FeedbackAvailability, type FeedbackCreated, type FeedbackDraft, type FeedbackType,
} from '@howlness/protocol';
import { exec, type ExecResult } from './exec.js';
import { ghErrorLine } from './github.js';

export type FeedbackRunner = (args: string[], options?: { input?: string; timeoutMs?: number }) => Promise<ExecResult>;

export interface FeedbackDeps {
  run?: FeedbackRunner;
  repo?: string;
  /** Whether `gh` can be used at all (`gh --version`). */
  ghAvailable?: () => Promise<boolean>;
}

const TYPES: FeedbackType[] = ['bug', 'enhancement'];

/**
 * The draft as the issue gets it, or the one thing the user has to fix. Title and body are trimmed, the type has to
 * be one of the two kinds, and both text limits are the issue's own (`FEEDBACK_TITLE_MAX`, `FEEDBACK_BODY_MAX`).
 */
export function checkFeedback(input: unknown): FeedbackDraft {
  const draft = (input && typeof input === 'object' ? input : {}) as Partial<FeedbackDraft>;
  const title = typeof draft.title === 'string' ? draft.title.trim() : '';
  const body = typeof draft.body === 'string' ? draft.body.trim() : '';
  const type = draft.type;
  if (!title) throw new Error('Add a title for the issue.');
  if (title.length > FEEDBACK_TITLE_MAX) throw new Error(`Keep the title to ${FEEDBACK_TITLE_MAX} characters at most.`);
  if (!TYPES.includes(type as FeedbackType)) throw new Error('Choose Bug or Feature suggestion.');
  if (!body) throw new Error('Describe what happened or what you would like to have.');
  if (body.length > FEEDBACK_BODY_MAX) throw new Error(`Keep the description to ${FEEDBACK_BODY_MAX} characters at most.`);
  return { title, type: type as FeedbackType, body };
}

/** The `gh issue create` arguments: the body goes over stdin (`--body-file -`) so it never lands in the process list. */
export function feedbackArgs(repo: string, draft: FeedbackDraft): string[] {
  return ['issue', 'create', '--repo', repo, '--title', draft.title, '--body-file', '-', '--label', FEEDBACK_LABELS[draft.type]];
}

/** The issue from `gh issue create`'s output (it prints the issue URL), or null when no URL was printed. */
export function issueFromOutput(stdout: string, repo: string): FeedbackCreated | null {
  const match = /https:\/\/github\.com\/([^\s/]+\/[^\s/]+)\/issues\/(\d+)/.exec(stdout);
  if (!match) return null;
  return { url: match[0], number: parseInt(match[2], 10), repo: match[1] || repo };
}

/**
 * The feedback routes. `available` is the `/api/feedback` answer the dialog is shown from (off unless `gh` answers);
 * `open` opens the issue and answers its link, or throws what the user can act on (the checks' wording, or gh's first
 * error line with any token in it blanked out).
 */
export function feedbackService(deps: FeedbackDeps = {}) {
  const repo = deps.repo ?? FEEDBACK_REPO;
  const run: FeedbackRunner = deps.run ?? ((args, options) => exec('gh', args, { input: options?.input, timeoutMs: options?.timeoutMs ?? 60_000 }));
  const ghAvailable = deps.ghAvailable ?? (async () => (await run(['--version'], { timeoutMs: 10_000 })).code === 0);

  return {
    async available(): Promise<FeedbackAvailability> {
      const ok = await ghAvailable().catch(() => false);
      return { available: ok, reason: ok ? null : 'The GitHub CLI (gh) is not installed or not signed in on this computer.', repo };
    },
    async open(input: unknown): Promise<FeedbackCreated> {
      const draft = checkFeedback(input);
      if (!(await ghAvailable().catch(() => false))) throw new Error('The GitHub CLI (gh) is not installed on this computer.');
      const result = await run(feedbackArgs(repo, draft), { input: draft.body, timeoutMs: 60_000 });
      if (result.code !== 0) throw new Error(ghErrorLine(new Error(result.stderr.trim() || result.stdout.trim() || 'gh issue create failed')));
      const created = issueFromOutput(result.stdout, repo);
      if (!created) throw new Error('gh opened the issue but did not report its link.');
      return created;
    },
  };
}
