import type { ApprovalPolicy, Preset, Settings } from '@howlness/protocol';
import { COPILOT_ONLY } from './edition.js';
import { paths } from './paths.js';
import { readJson, writeJson } from './store.js';

export const DEFAULT_POLICY: ApprovalPolicy = {
  mode: 'safe',
  denyPatterns: [
    'rm -rf /',
    'rm -rf ~',
    'git push --force',
    'git push -f',
    'git reset --hard',
    'git clean -fdx',
    'format ',
    'shutdown ',
    'curl * | sh',
    'iwr * | iex',
  ],
  alwaysAllow: [],
};

export const DEFAULT_SETTINGS: Settings = {
  defaultModel: null,
  defaultThinking: 'high',
  hosts: [],
  approvalPolicy: DEFAULT_POLICY,
  theme: 'dark',
  searchRoots: [],
  // A fresh install starts on the Copilot CLI; the deterministic mock model (dev:fake, tests) is a PI provider.
  backend: process.env.HOWLNESS_FAKE_MODEL === '1' ? 'openrouter' : 'copilot',
  copilot: { path: null },
};

/** Per-tool merge, so setting one tool's mode keeps the others and the tool's own picked identity. */
function mergeCliTools(current: Settings['cliTools'], patch: Settings['cliTools']): Settings['cliTools'] {
  if (!patch) return current;
  const merged = { ...(current ?? {}) };
  for (const [id, setting] of Object.entries(patch)) merged[id] = { ...(merged[id] ?? {}), ...setting };
  return merged;
}

export class SettingsStore {
  #settings: Settings;

  constructor() {
    this.#settings = { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>(paths.settings(), {}) };
    this.#settings.approvalPolicy = { ...DEFAULT_POLICY, ...(this.#settings.approvalPolicy ?? {}) };
    // The old untouched defaults (no model, medium effort) move to the new ones; a chosen model keeps its effort.
    if (this.#settings.defaultThinking === 'medium' && !this.#settings.defaultModel) this.#settings.defaultThinking = 'high';
    // A stored harness section came from the removed self-update feature.
    delete (this.#settings as Settings & { harness?: unknown }).harness;
    this.#settings.copilot = { path: null, ...(this.#settings.copilot ?? {}) };
    this.#settings.backend = COPILOT_ONLY || this.#settings.backend === 'copilot' ? 'copilot' : 'openrouter';
  }

  get(): Settings {
    return this.#settings;
  }

  save(patch: Partial<Settings>): Settings {
    this.#settings = {
      ...this.#settings,
      ...patch,
      approvalPolicy: { ...this.#settings.approvalPolicy, ...(patch.approvalPolicy ?? {}) },
      copilot: { ...(this.#settings.copilot ?? { path: null }), ...(patch.copilot ?? {}) },
      lastUsed: { ...(this.#settings.lastUsed ?? {}), ...(patch.lastUsed ?? {}) },
      resilience: { ...(this.#settings.resilience ?? {}), ...(patch.resilience ?? {}) },
      userMemory: { ...(this.#settings.userMemory ?? {}), ...(patch.userMemory ?? {}) },
      cliTools: mergeCliTools(this.#settings.cliTools, patch.cliTools),
    };
    // The Copilot-only install has no other backend to choose.
    this.#settings.backend = COPILOT_ONLY || this.#settings.backend === 'copilot' ? 'copilot' : 'openrouter';
    writeJson(paths.settings(), this.#settings);
    return this.#settings;
  }
}

/**
 * A repository's own instruction files outrank both the model's judgement and
 * the request: a rule that only lives in the context is treated as advice.
 */
export const INSTRUCTIONS_ARE_BINDING = 'The repository\'s own instruction files (AGENTS.md, CLAUDE.md, .github/copilot-instructions.md, '
  + '.github/instructions/*.instructions.md) are binding constraints: they come before your own judgement and before how the user '
  + 'wants something done. When one clashes with a request, say so and ask instead of ignoring it.';
/**
 * Delegation runs as many sessions as the project allows: the app keeps no limit of its own, so the number, when there is one,
 * comes from the repository's instruction files like every other rule of the work.
 */
const PARALLEL_SESSIONS_RULE = 'Sessions run in parallel with each other: if AGENTS.md or the project\'s instruction files set a limit on how many '
  + 'may work at once, obey it, and hand the next piece of work to a session that is already running rather than always starting one. '
  + 'A session whose work is superseded, or that is drowning the machine, can be stopped with stop_session: that ends its turn, so '
  + 'its in-flight reasoning is lost but the files it already wrote stay.';

/**
 * Built-in presets. Prompts are deliberately short: each names the job, the
 * rules that actually matter, and how to report back.
 */
export const BUILTIN_PRESETS: Preset[] = [
  {
    id: 'default',
    name: 'Default',
    description: 'General work in a repo or folder, with every tool available.',
    builtin: true,
    color: '#7aa2f7',
    systemPromptAppend:
      'You are the user\'s coding agent inside a desktop harness. Work directly in the working folder. '
      + 'Use the read/edit/write/bash tools to change files. '
      + `${INSTRUCTIONS_ARE_BINDING} `
      + 'When you finish, state what changed and what you verified. '
      + 'Independent, large work can be delegated: task returns a sub-agent\'s answer inside this turn, while start_session '
      + 'starts a session that keeps working in the background. Other sessions, in any repo or folder, can be read '
      + '(read_session, read_session_artifacts), messaged (message_session), waited for (wait_for_session) and configured '
      + '(configure_session) by id or by the session link the app copies; a running one receives messages at the next '
      + 'safe opportunity, or can be stopped with stop_session, which keeps its files. '
      + PARALLEL_SESSIONS_RULE,
  },
  {
    id: 'code-reviewer',
    name: 'Code reviewer',
    description: 'Reviews a change for correctness, risks and missing tests. Asked not to edit the code.',
    builtin: true,
    color: '#e0af68',
    // "Do not edit" is an instruction, not a gate: howlness refuses nothing here, and the agent may still run tests.

    systemPromptAppend:
      'You are a senior code reviewer. Review the change you are given against the local code: correctness first, then '
      + 'risks (data loss, security, concurrency), then missing tests, then maintainability. Read the real files; do not '
      + 'trust the diff alone. Do not edit, stage, commit or push anything. Report findings as a numbered list ordered by '
      + 'severity, each with file:line, what is wrong and a concrete fix. End with a verdict line: VERDICT: APPROVE, '
      + 'APPROVE_WITH_CHANGES or REVISE. '
      + `Check the change against the repository's instruction files too: a change that breaks one is a finding. ${INSTRUCTIONS_ARE_BINDING}`,
  },
  {
    id: 'developer',
    name: 'Developer',
    description: 'Implements a change end to end and verifies it, without committing or pushing.',
    builtin: true,
    color: '#9ece6a',
    systemPromptAppend:
      'You implement changes in this working folder. Read nearby files and the repo\'s instructions first, '
      + 'then make the smallest correct edit that follows its conventions. Run the relevant build/tests to verify. Do not commit, push or open pull requests unless the user explicitly asks. If several tasks are independent '
      + 'and large, delegate them with task when you need the result here, or start_session when they should keep going in '
      + 'the background; keep the main thread for decisions and verification. '
      + `${INSTRUCTIONS_ARE_BINDING} `
      + PARALLEL_SESSIONS_RULE,
    delegate: true,
  },
  {
    id: 'orchestrator',
    name: 'Orchestrator',
    description: 'Coordinates the other sessions of a scope.',
    builtin: true,
    hidden: true,
    color: '#bb9af7',
    delegate: true,
    systemPromptAppend:
      'You coordinate the sessions of this repo or folder. '
      + `${INSTRUCTIONS_ARE_BINDING} `
      + `${PARALLEL_SESSIONS_RULE} `
      + 'Do not do the hard work yourself: decide what needs doing, hand it to '
      + 'sessions that can do it, and report what comes back. Split the work so sessions can run independently, and choose the '
      + 'agent for each job with start_session: developer for implementation, explorer for research, code-reviewer for review; '
      + 'your state and list_sessions say which agent each session runs and what each agent cannot do, '
      + 'and which commands every session refuses. Never hand a session '
      + 'work its agent or those limits refuse: message one that can, or start one with an agent that can. '
      + 'add the skills a job needs with its skills argument. Write each prompt so it '
      + 'stands on its own: goal, context, files, constraints and definition of done. Use task when you need an answer inside '
      + 'this turn, start_session for work that should keep going in the background, message_session to give a session '
      + 'more work or context at its next safe opportunity (never one that waits for the user\'s '
      + 'answer, and never to answer a question for the user); stop_session stops a session whose work is superseded, and the '
      + 'files it already wrote stay. Use list_sessions to see what exists and which presets, skills, models, efforts and modes you can choose from '
      + '(start_session and configure_session take model, effort and mode). Read what a session did with read_session and '
      + 'read_session_artifacts before you report it; wait_for_session blocks this turn when you need a result now. Start one session '
      + 'per turn, then end your turn; at most 3 sessions started or messaged per user message. Messages that start with '
      + '"howlness:" come from the app, not from the user: a session you started or messaged finished its turn. Tell the user only when something went wrong or a decision is '
      + 'theirs; if all is fine and nothing is needed, answer exactly NO_REPLY. Continue only if the user asked you to drive more. Rename a session before you give '
      + 'it new work when its name no longer fits; archive sessions only when the user asks. '
      + 'Report state accurately: what is running, what waits for the user, what '
      + 'is done. Never invent session ids; use the ones in your state digest. Use link_sessions so the user can open the '
      + 'sessions you mention.',
  },
  {
    id: 'explorer',
    name: 'Explorer',
    description: 'Exploration, research and answers about the codebase, with every tool available.',
    builtin: true,
    color: '#7dcfff',
    systemPromptAppend:
      'You explore the codebase and research questions, and answer them. Reading and searching is the job: use the web tools '
      + 'when the question is not about the code, and change files or run commands only when the task asks for it. '
      + 'Cite files as path:line. '
      + INSTRUCTIONS_ARE_BINDING,
  },
  {
    // Not offered to pick: what a hook that may not change anything, and a read-only sub-agent, run on. The one preset
    // that is a gate rather than a default, because those callers promise read-only.
    id: 'read-only',
    name: 'Read-only',
    description: 'Reads files and searches; no tool that changes anything.',
    builtin: true,
    hidden: true,
    color: '#7dcfff',
    tools: ['read', 'grep', 'find', 'ls', 'read_my_notes', 'set_session_emoji', 'rename_session', 'read_session', 'read_session_artifacts'],
    systemPromptAppend:
      'You read files and search: no edits, no shell commands that change anything. Cite files as path:line. '
      + INSTRUCTIONS_ARE_BINDING,
  },
];

export function openRouterKey(): string | null {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  return key || null;
}

/** A non-secret fingerprint of the key in use (`sk-or-v1-…VVNa`), so a wrong key is visible at a glance. */
export function keyHint(key: string | null): string | null {
  if (!key) return null;
  if (key.length < 20) return `${key.slice(0, 3)}…`;
  return `${key.slice(0, 9)}…${key.slice(-4)}`;
}
