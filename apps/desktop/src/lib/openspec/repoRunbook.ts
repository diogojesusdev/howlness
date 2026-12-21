import { runbookSlug, type RunbookEnv } from '@howlness/protocol';

/** The most of the current runbook that goes into the regenerate prompt (the engine caps the workspace runbook the same way). */
export const MAX_RUNBOOK_IN_PROMPT = 8000;

/** What each environment's runbook is called in the UI. */
export const ENV_LABEL: Record<RunbookEnv, string> = { local: 'Local env', k8s: 'K8s env' };

/**
 * The short subject of a runbook session: the environment and the repo whose runbook it writes. The rail shows it after
 * the stage tag, so a Runbook for another repo or the other environment reads as a different run.
 */
export const runbookSubject = (env: RunbookEnv, repo: string): string => `${ENV_LABEL[env]} · ${repo}`;

/** The short subject of a link session: the two services it links. */
export const linkSubject = (from: string, to: string): string => `${from} → ${to}`;

export type RunbookPromptInput = {
  /** Which environment's runbook this is. */
  env: RunbookEnv;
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

/** Where a repo's runbook of one environment lives, relative to the env folder. */
export const repoRunbookPath = (repo: string, env: RunbookEnv): string => `runbooks/${runbookSlug(repo)}.${env}.md`;

/**
 * What env.json looks like, for the prompt: the Code row's Start, Stop and links come from it, not from the runbook.
 * Same shape as the Local env stage asks for (engine `custom.ts`).
 */
export const ENV_JSON_FORMAT = '{"start":{"command":"<one command that starts every service>"},'
  + '"services":[{"name":"<unique name>","repo":"<repo>","port":<number>,"url":"http://localhost:<port>/","health":"http://localhost:<port>/<health path>",'
  + '"start":{"command":"<command that starts only this service>","cwd":"<absolute folder: the checkout of the repo>"},"stop":{"command":"<command that stops only this service>"}}],'
  + '"links":[{"from":"<service that calls>","to":"<service it calls>","setting":"<short description>","file":"<absolute path of a git-ignored settings file>",'
  + '"key":"<setting name>","value":"<value that points it at the local service>","unlinkValue":"<the value it has otherwise>"}]}';

/**
 * The prompt of "Regenerate with AI": it goes into a new session's composer for the user to edit and send, so
 * it is plain text that names the repo, its checkout, the env folder, the file to write and what is there now.
 * The Local env one also writes env.json (the Code row's Start, Stop and links); the K8s env one reads the cluster.
 */
export function regenerateRunbookPrompt(input: RunbookPromptInput): string {
  return input.env === 'k8s' ? k8sPrompt(input) : localPrompt(input);
}

function k8sPrompt(input: RunbookPromptInput): string {
  const dir = input.envDir.replace(/[\\/]+$/, '');
  const current = input.current.slice(0, MAX_RUNBOOK_IN_PROMPT);
  const cut = input.current.length > MAX_RUNBOOK_IN_PROMPT ? '\n(cut: the runbook continues in the file)' : '';
  return [
    `Write the K8s env runbook of the repo "${input.repo}" for this change: where its feature-branch deployment runs in the Kubernetes cluster, how to check it, and how it is linked to other services.`,
    '',
    `- Repo: ${input.repo}`,
    `- Checkout (worktree): ${input.worktree ?? 'none yet'}`,
    `- Env folder: ${input.envDir}`,
    `- Services in env.json: ${input.services.length ? input.services.join(', ') : 'none listed'}`,
    `- Write the runbook to: ${dir}/${repoRunbookPath(input.repo, 'k8s')}`,
    '',
    'Use the Kubernetes MCP tools, read-only: change nothing in the cluster. Find the deployment of this change by the change name or the end of the branch name; if nothing matches, ask me for its name instead of guessing. '
      + 'Never touch production or a namespace that looks like it, and never print or save a secret: plain settings only. '
      + 'Read env.json first and keep what it says about other repos. Cover: the services and their public addresses, a URL that answers when each is up, '
      + 'and the ConfigMap keys that point it at other services (context, namespace, ConfigMap, key, current value). '
      + 'Only this runbook changes (and, if env.json lacks this deployment, its remote services and links as the K8s env stage records them). The Local env runbook stays as it is.',
    '',
    input.current.trim() ? `Current runbook:\n\n${current}${cut}` : 'There is no K8s env runbook for this repo yet.',
  ].join('\n');
}

function localPrompt(input: RunbookPromptInput): string {
  const file = `${input.envDir.replace(/[\\/]+$/, '')}/${repoRunbookPath(input.repo, 'local')}`;
  const current = input.current.slice(0, MAX_RUNBOOK_IN_PROMPT);
  const cut = input.current.length > MAX_RUNBOOK_IN_PROMPT ? '\n(cut: the runbook continues in the file)' : '';
  return [
    `Write the Local env runbook of the repo "${input.repo}" for this change: how to start, stop and link its services on this computer.`,
    '',
    `- Repo: ${input.repo}`,
    `- Checkout (worktree): ${input.worktree ?? 'none yet'}`,
    `- Env folder: ${input.envDir}`,
    `- Services in env.json: ${input.services.length ? input.services.join(', ') : 'none listed'}`,
    `- Write the runbook to: ${file}`,
    `- Also write ${input.repo}'s services into: ${input.envDir.replace(/[\\/]+$/, '')}/env.json`,
    '',
    'Read the repo and env.json, keep what is still right in the current runbook and fix the rest.',
    `The runbook alone gives the Code row no Start button: that comes from env.json, so make sure env.json describes how "${input.repo}" starts and stops. `
      + `If env.json exists, read it first and keep every other repo's services and links; add or replace only the entries whose "repo" is "${input.repo}". `
      + `Plain JSON, no comments, absolute paths, localhost URLs: ${ENV_JSON_FORMAT}. Check that it is valid JSON and that the ports are the real ones. `
      + 'Only the runbook and env.json change: nothing in the repo does, and no secret goes into either file.',
    '',
    input.current.trim() ? `Current runbook:\n\n${current}${cut}` : 'There is no runbook for this repo yet.',
  ].join('\n');
}

/** The part of the Kubernetes MCP preset that decides whether a K8s runbook draft can start. */
export interface K8sPresetState {
  installed?: boolean;
  configured?: boolean;
}

/**
 * Whether a repo's runbook draft needs its setup gate: Local never; K8s when the K8s env stage is off or the Kubernetes
 * MCP preset is not installed and configured. Same rule as ChangeRepos' sparkle and the graph's link popover.
 */
export function runbookGateNeeded(env: RunbookEnv, stageOn: boolean, preset: K8sPresetState | null | undefined): boolean {
  if (env === 'local') return false;
  return !stageOn || !preset?.installed || !preset?.configured;
}

/**
 * Whether a service's run controls (Start, Stop, Reload) are offered: only once the env's runbook exists — it is the
 * runbook that defines the services — and nothing is drafting a new one right now. You cannot start a service the
 * runbook has not defined.
 */
export function envRunControls(hasRunbook: boolean, generating: boolean): boolean {
  return hasRunbook && !generating;
}

/** A session as the rule below reads it: its state and its OpenSpec tag (the subject is optional: the runbook prompt names both). */
export interface RunbookSessionLike {
  state: string;
  title?: string | null;
  openspec?: { change?: string | null; stage?: string | null; subject?: string | null } | null;
}

/**
 * Whether a Runbook session of this change is being written right now (running, or waiting for the user) for one env of
 * a repo. The session is tagged with the runbook stage; its tag subject (when the stage tags carry one) or its title
 * says which env and repo it draws up — "Local env · planning-ui" — and then it only holds back that one's controls.
 * An unnamed runbook session (a stage session's tag has no subject yet) is treated as drawing up the change's env:
 * the controls of the whole change wait rather than guess the wrong one is free.
 */
export function runbookGenerating(
  sessions: ReadonlyArray<RunbookSessionLike>,
  input: { change: string; repo: string; name?: string | null; env: RunbookEnv; stage?: string },
): boolean {
  const envWord = ENV_LABEL[input.env].toLowerCase();
  const repoWord = input.repo.toLowerCase();
  const nameWord = input.name?.toLowerCase() ?? '';
  const stage = input.stage ?? 'Runbook';
  return sessions.some((session) => {
    if (session.state !== 'running' && session.state !== 'needs') return false;
    const tag = session.openspec;
    if (!tag || tag.change !== input.change || tag.stage !== stage) return false;
    const text = `${tag.subject ?? ''} ${session.title ?? ''}`.trim().toLowerCase();
    // A stage session's title is only "Runbook · <change>" (its tag has no subject yet): it names no env, so the
    // change's controls wait rather than guess.
    if (!text.includes('local env') && !text.includes('k8s env')) return true;
    return text.includes(envWord) && (text.includes(repoWord) || (!!nameWord && text.includes(nameWord)));
  });
}
