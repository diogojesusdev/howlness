import { runbookSlug } from '@howlness/protocol';

/** The most of the current runbook that goes into the regenerate prompt (the engine caps the workspace runbook the same way). */
export const MAX_RUNBOOK_IN_PROMPT = 8000;

export type RunbookPromptInput = {
  /** Repo as the Code row names it. */
  repo: string;
  /** The change's checkout of the repo, when there is one. */
  worktree: string | null;
  /** The change's env folder (where env.json and runbooks/ live). */
  envDir: string;
  /** Services env.json lists for this repo. */
  services: string[];
  /** What the runbook says now, '' when there is none. */
  current: string;
};

/** Where a repo's runbook lives, relative to the env folder. */
export const repoRunbookPath = (repo: string): string => `runbooks/${runbookSlug(repo)}.md`;

/**
 * The prompt of "Regenerate with AI": it goes into a new session's composer for the user to edit and send, so
 * it is plain text that names the repo, its checkout, the env folder, the file to write and what is there now.
 */
export function regenerateRunbookPrompt(input: RunbookPromptInput): string {
  const file = `${input.envDir.replace(/[\\/]+$/, '')}/${repoRunbookPath(input.repo)}`;
  const current = input.current.slice(0, MAX_RUNBOOK_IN_PROMPT);
  const cut = input.current.length > MAX_RUNBOOK_IN_PROMPT ? '\n(cut: the runbook continues in the file)' : '';
  return [
    `Write the runbook of the repo "${input.repo}" for this change: how to start, stop and link its services on this computer.`,
    '',
    `- Repo: ${input.repo}`,
    `- Checkout (worktree): ${input.worktree ?? 'none yet'}`,
    `- Env folder: ${input.envDir}`,
    `- Services in env.json: ${input.services.length ? input.services.join(', ') : 'none listed'}`,
    `- Write the result to: ${file}`,
    '',
    'Read the repo and env.json, keep what is still right in the current runbook and fix the rest. Only this file changes.',
    '',
    input.current.trim() ? `Current runbook:\n\n${current}${cut}` : 'There is no runbook for this repo yet.',
  ].join('\n');
}
