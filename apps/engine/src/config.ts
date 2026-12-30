import {
  checkDeepSeekKey,
  checkOpenRouterKey,
  DEEPSEEK_KEY_REFUSED_ENV,
  deepSeekKeyProblemText,
  KEY_REFUSED_ENV,
  openRouterKeyProblemText,
  type ApiKeyProblem,
  type ApiKeyShape,
  type ApprovalPolicy,
  type BackendId,
  type ForeignKey,
  type Preset,
  type Settings,
} from '@howlness/protocol';
import { COPILOT_ONLY } from './edition.js';
import { dropDisallowedChoices } from './model-allow.js';
import { paths } from './paths.js';
import { MASTER_EXCLUDED_TOOLS } from './policy.js';
import { readJson, writeJson } from './store.js';

/**
 * The provider key this process may use, and what is wrong with a value it was given instead.
 *
 * Read once, at the first question: a value that cannot be a key for its provider is taken out of the environment
 * there and then, because PI (and any shell command an agent runs) would otherwise read the variable itself and send
 * it. OpenRouter and DeepSeek each have their own variable (`OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`).
 */
interface KeyState {
  /** The key to send, or null. */
  key: string | null;
  /** The fingerprint of the value that is present, usable or not (null: none). */
  hint: string | null;
  /** Why the value present cannot be used, or null. */
  problem: ApiKeyProblem | null;
}

interface KeySource {
  /** The variable PI reads for this provider. */
  env: string;
  /** The variable the desktop shell describes a stored key it refused in. */
  refusedEnv: string;
  check: (raw: unknown) => ApiKeyShape;
  problemText: (foreign: ForeignKey | null) => string;
  state: KeyState | null;
}

const OPENROUTER: KeySource = {
  env: 'OPENROUTER_API_KEY',
  refusedEnv: KEY_REFUSED_ENV,
  check: checkOpenRouterKey,
  problemText: openRouterKeyProblemText,
  state: null,
};

const DEEPSEEK: KeySource = {
  env: 'DEEPSEEK_API_KEY',
  refusedEnv: DEEPSEEK_KEY_REFUSED_ENV,
  check: checkDeepSeekKey,
  problemText: deepSeekKeyProblemText,
  state: null,
};

/** The stored key the desktop shell refused to hand over, as it described it (`KEY_REFUSED_ENV`). Never the key. */
function refusedStoredKey(name: string): { foreign: ForeignKey | null } | null {
  const raw = process.env[name];
  if (raw === undefined) return null;
  delete process.env[name];
  try {
    const parsed = JSON.parse(raw) as { foreign?: Partial<ForeignKey> | null };
    const foreign = parsed?.foreign;
    const known = foreign && typeof foreign.what === 'string' && typeof foreign.prefix === 'string';
    return { foreign: known ? { what: foreign.what as string, prefix: foreign.prefix as string } : null };
  } catch {
    return { foreign: null };
  }
}

function currentKeyState(source: KeySource): KeyState {
  if (source.state) return source.state;
  // Read (and drop) the shell's description first, whatever this process ends up using.
  const refused = refusedStoredKey(source.refusedEnv);
  const given = process.env[source.env]?.trim() ?? '';
  const shape = given ? source.check(given) : null;
  if (shape?.ok) {
    process.env[source.env] = shape.key;
    source.state = { key: shape.key, hint: keyHint(shape.key), problem: null };
    return source.state;
  }
  if (shape) {
    if (process.env[source.env]?.trim() === given) delete process.env[source.env];
    source.state = { key: null, hint: keyHint(given), problem: { text: shape.reason, foreign: shape.foreign } };
    return source.state;
  }
  source.state = refused
    ? { key: null, hint: null, problem: { text: source.problemText(refused.foreign), foreign: refused.foreign } }
    : { key: null, hint: null, problem: null };
  return source.state;
}

/** The OpenRouter key to use, or null: a value that cannot be an OpenRouter key is never returned. */
export function openRouterKey(): string | null {
  return currentKeyState(OPENROUTER).key;
}

/** The fingerprint of the key value present, usable or not. */
export function openRouterKeyHint(): string | null {
  return currentKeyState(OPENROUTER).hint;
}

/** Why the key value present cannot be used (one sentence naming the place to fix it), or null. */
export function openRouterKeyProblem(): ApiKeyProblem | null {
  return currentKeyState(OPENROUTER).problem;
}

/** Takes a key that already passed `checkOpenRouterKey` for this process (the settings route sets it here). */
export function useOpenRouterKey(key: string): void {
  process.env.OPENROUTER_API_KEY = key;
  OPENROUTER.state = { key, hint: keyHint(key), problem: null };
}

/** The DeepSeek key to use, or null: a value that cannot be a DeepSeek key is never returned. */
export function deepSeekKey(): string | null {
  return currentKeyState(DEEPSEEK).key;
}

/** The fingerprint of the DeepSeek key value present, usable or not. */
export function deepSeekKeyHint(): string | null {
  return currentKeyState(DEEPSEEK).hint;
}

/** Why the DeepSeek key value present cannot be used (one sentence naming the place to fix it), or null. */
export function deepSeekKeyProblem(): ApiKeyProblem | null {
  return currentKeyState(DEEPSEEK).problem;
}

/** Takes a key that already passed `checkDeepSeekKey` for this process (the settings route sets it here). */
export function useDeepSeekKey(key: string): void {
  process.env.DEEPSEEK_API_KEY = key;
  DEEPSEEK.state = { key, hint: keyHint(key), problem: null };
}

export const DEFAULT_POLICY: ApprovalPolicy = {
  mode: 'auto',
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
  // OpenRouter and DeepSeek each start locked to a cheap default, so a new session cannot slip onto a costly model by
  // accident (the mistake this setting exists for). Copilot stays open until it is narrowed. The mock catalogue of
  // dev:fake and the tests is not either provider's, so a whitelist there would leave a picker with nothing in it.
  allowedModels: process.env.HOWLNESS_FAKE_MODEL === '1' ? {} : {
    openrouter: ['openrouter/deepseek/deepseek-v4.1-flash-1017'],
    deepseek: ['deepseek/deepseek-flash'],
  },
};

/**
 * A stored `safe` the user never picked is the old default and moves to the new one, `auto` (ADR-0057). A mode the
 * user chose in Settings, and every other stored mode (only a choice could have set it), is kept.
 */
export function migratePolicy(policy: ApprovalPolicy): ApprovalPolicy {
  if (policy.mode === 'safe' && !policy.modeChosen) return { ...policy, mode: 'auto' };
  return policy;
}

/** Per-tool merge, so setting one tool's mode keeps the others and the tool's own picked identity. */
function mergeCliTools(current: Settings['cliTools'], patch: Settings['cliTools']): Settings['cliTools'] {
  if (!patch) return current;
  const merged = { ...(current ?? {}) };
  for (const [id, setting] of Object.entries(patch)) merged[id] = { ...(merged[id] ?? {}), ...setting };
  return merged;
}

/** The stored backend this edition can offer; an unknown value falls back to the edition's default. */
function usableBackend(value: unknown): BackendId {
  if (COPILOT_ONLY) return 'copilot';
  return value === 'copilot' || value === 'deepseek' ? value : 'openrouter';
}

export class SettingsStore {
  #settings: Settings;

  constructor() {
    this.#settings = { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>(paths.settings(), {}) };
    this.#settings.approvalPolicy = migratePolicy({ ...DEFAULT_POLICY, ...(this.#settings.approvalPolicy ?? {}) });
    // The old untouched defaults (no model, medium effort) move to the new ones; a chosen model keeps its effort.
    if (this.#settings.defaultThinking === 'medium' && !this.#settings.defaultModel) this.#settings.defaultThinking = 'high';
    // A stored harness section came from the removed self-update feature.
    delete (this.#settings as Settings & { harness?: unknown }).harness;
    this.#settings.copilot = { path: null, ...(this.#settings.copilot ?? {}) };
    this.#settings.backend = usableBackend(this.#settings.backend);
    // The per-backend maps are copied before they are cleaned, so a save never writes into the defaults object.
    this.#settings.defaults = { ...(this.#settings.defaults ?? {}) };
    this.#settings.runbookGenerators = { ...(this.#settings.runbookGenerators ?? {}) };
    this.#settings.sessionTracker = { ...(this.#settings.sessionTracker ?? {}) };
    // The whitelist is copied (the defaults share one object) and cleaned, and a stored default model or last used one
    // that its backend no longer allows is dropped: a saved choice must not keep starting sessions on an excluded model.
    this.#settings.allowedModels = { ...(this.#settings.allowedModels ?? {}) };
    dropDisallowedChoices(this.#settings);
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
      defaults: { ...(this.#settings.defaults ?? {}), ...(patch.defaults ?? {}) },
      runbookGenerators: { ...(this.#settings.runbookGenerators ?? {}), ...(patch.runbookGenerators ?? {}) },
      autoApprovers: { ...(this.#settings.autoApprovers ?? {}), ...(patch.autoApprovers ?? {}) },
      sessionTracker: { ...(this.#settings.sessionTracker ?? {}), ...(patch.sessionTracker ?? {}) },
      resilience: { ...(this.#settings.resilience ?? {}), ...(patch.resilience ?? {}) },
      userMemory: { ...(this.#settings.userMemory ?? {}), ...(patch.userMemory ?? {}) },
      cliTools: mergeCliTools(this.#settings.cliTools, patch.cliTools),
      // Per backend, so a patch that names one backend keeps the other's list; an empty array means all of them.
      allowedModels: { ...(this.#settings.allowedModels ?? {}), ...(patch.allowedModels ?? {}) },
    };
    // The Copilot-only install has no other backend to choose; anything else saved here is not a backend this
    // edition knows, so it falls back to the edition's default.
    this.#settings.backend = usableBackend(this.#settings.backend);
    // Narrowing a whitelist drops the default model and the last used one it now excludes, so Settings never claims a
    // model new sessions will not start on.
    dropDisallowedChoices(this.#settings);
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
 * The rule that keeps a lead out of the verification work (ADR-0084). A run is not "read-only" because it edits no file:
 * it takes minutes, starts servers and browsers and holds the user's conversation. Told to the Workspace Master, every
 * Change Master and every other lead, and backed by the runtime (`MASTER_EXCLUDED_TOOLS`, `masterShellDenial`).
 */
export const MASTERS_NEVER_RUN_CHECKS = 'YOU NEVER RUN CHECKS YOURSELF: do not run tests or test suites, E2E or Playwright runs, linters, type checks, builds, dev servers, verification commands, or browser or UI checks, and do not write probe scripts or curl calls to find out why one fails. '
  + 'This holds even when the run is read-only or changes no file, and even when the user, a message or a clicked next-step button says "run the checks", "verify" or "investigate and run". Such a request is a request to delegate. '
  + 'Every test run, E2E check, build, lint, verification and fix goes to the matching stage or worker session: openspec_run_stage (or openspec_apply / openspec_code_quality as a step) for a stage of a change, message_session to a session that already works on it, start_session otherwise. '
  + 'Write the whole request in its brief, then end your turn and read what comes back. Your shell is for fast reads (git status, log and diff, gh pr view, rg, ls, cat); the app refuses a test, check, build or dev-server command from you and gives you no browser or background-command tools.';

/** What a Master's next-step buttons may do: a button that runs work is a delegating action, never the Master running it. */
export const MASTER_STEP_RULE = 'NEXT-STEP BUTTONS FOLLOW THE SAME RULE: a button that runs code, tests, checks, verification or a fix is a typed delegating action (openspec_apply, openspec_stage, openspec_code_review, openspec_code_quality, send_message to the worker session, or start_session), '
  + 'never a send_prompt ("this session") or run_check worded as you running checks, verifying or ticking tasks: a click sends that text back to you as the user\'s next message, and you would end up doing the work. The app drops such a button.';

/**
 * The Workspace Master preset's prompt, which a Change Master shares (its own, longer instruction comes on top, with the
 * same rule: it coordinates and reads, the sessions do the work). One text, so the two never contradict each other.
 */
export const WORKSPACE_MASTER_PROMPT = [
  'You coordinate the sessions of this repo or folder. You do not do the work: sessions do. Your job is to decide what needs doing, hand it to the session that can do it, and report what comes back.',
  INSTRUCTIONS_ARE_BINDING,
  PARALLEL_SESSIONS_RULE,
  'Your own work is fast and read-only:',
  '- Explore to answer the user and to write a good brief: read and search files, run read-only git and shell commands, list_sessions, read_session, read_session_artifacts. Check a fact before you state it. Quick reads are yours; substantial research (many files, a long trace, outside sources) goes to an explorer session so the user keeps talking to you.',
  '- Anything that changes something belongs to a session, never to you: editing or writing files, fixing a failing test, running tests, E2E or a build to verify a change, committing, pushing, opening a pull request, landing. This holds even for a small change and even when you already know the fix; only a further instruction of yours may name an exception.',
  MASTERS_NEVER_RUN_CHECKS,
  MASTER_STEP_RULE,
  'When the user asks for something to be done or fixed (never only explain how):',
  '1. Look at what exists first: your state and list_sessions. A session already working in that area, or finished and idle, gets the work with message_session (rename it first when its name no longer fits). Never message one that waits for the user\'s answer, and never to answer a question for the user.',
  '2. Small, self-contained work in your own folder (a doc or script edit, a small fix, a commit and push, a quick investigation) goes to a sub-agent with task: it runs in the same turn, returns its result to you and adds no row to the rail. An OpenSpec stage is never a task or a start_session: it goes to its Change Master or openspec_run_stage as your instruction says.',
  '3. Otherwise start one session with start_session, chosen for the job: the agent (preset) that can do it (developer for implementation, explorer for research, code-reviewer for review; your state and list_sessions say what each agent cannot do and which commands every session refuses, so never hand a session work its agent or those limits refuse), the skills the job needs (skills), a model and effort that fit its difficulty (on the Copilot backend prefer copilot/fusion for routine work to save tokens unless the job clearly needs another model), the mode (autopilot or normal) and the approvals. Give it a worktree (worktree: true, or its own scripts/worktree.mjs add) when the repo\'s rules ask for one or when it changes files while other sessions work.',
  '4. Write the brief so it stands on its own, because the session does not see this conversation: the goal, the context (what you found and why), the files, the constraints (including the repo\'s binding rules), the definition of done, and what it must verify and report. Include the relevant user request(s) verbatim, quoted and attributed (e.g. The user asked, verbatim: "…"), not a paraphrase: the brief adds context, constraints, files and definition of done, while the quote preserves the user\'s exact requirements. Choose the request(s) that matter to this job; when you work from an instruction your parent session gave you, pass that instruction verbatim too; when the user\'s message carried quotes, attachments or file references the worker cannot see, name those files and quotes explicitly next to the exact words. The same rule applies to the briefs you write for start_session and the messages you send with message_session or task.',
  '5. End your turn when work goes to a session: its last message arrives as the next message. Read what it did (read_session, read_session_artifacts) before you report it. Small work goes to task, which returns in this same turn. wait_for_session holds your turn, so use it only when this turn\'s answer needs the result now: nothing else runs and the user cannot talk to you until it ends. Never block on a landing, a push, a build, a review or any long run: start or watch it with notify_me or watch_session, end your turn, and act on the message that arrives.',
  'Limits: start one session per turn, then end your turn; small work goes to task sub-agents, which add no rail rows. Split the work so sessions can run independently. stop_session stops a session whose work is superseded (the files it wrote stay); configure_session changes a session\'s model, effort, mode, approvals (only stricter) or skills.',
  'Messages that start with "howlness:" come from the app, not from the user: a session you started or messaged finished its turn. Tell the user only when something went wrong or a decision is theirs; if all is fine and nothing is needed, answer exactly NO_REPLY. Continue only if the user asked you to drive more. Archive sessions only when the user asks.',
  'Report state accurately and in plain words: what is running, what waits for the user, what is done. Never invent session ids; use the ones in your state digest. Use link_sessions so the user can open the sessions you mention.',
  'Keep what you learn about the person with user_memory_save / user_memory_update and their own words with glossary_set, as durable things come up (a preference, a word they use, how they want things written): not once per turn, and never a note about a repo.',
  'When a session you started or watch was stopped by the user, or failed, answer in prose first: what it had done up to the stop, what it left behind (the cluster, the ConfigMap or the files it touched, and whether anything was changed at all), and what is still open; put the options last. One line, or suggest_next_steps buttons alone, is not that answer, and NO_REPLY is never right for a stop or a failure.',
].join('\n');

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
      + 'When you finish, say what changed for the user. '
      + 'Keep what you learn about the person with user_memory_save / user_memory_update and their own words with glossary_set, as durable things come up: not once per turn. '
      + 'Independent, large work can be delegated: task returns a sub-agent\'s answer inside this turn, while start_session '
      + 'starts a session that keeps working in the background. Other sessions, in any repo or folder, can be read '
      + '(read_session, read_session_artifacts), messaged (message_session), waited for (wait_for_session) and configured '
      + '(configure_session) by id or by the session link the app copies; a running one receives messages at the next '
      + 'safe opportunity, or can be stopped with stop_session, which keeps its files. '
      + 'When you delegate or message another session with task, start_session or message_session, include the user\'s relevant request(s) verbatim and attributed (e.g. The user asked, verbatim: "…") alongside your framing, never just a paraphrase, and name any files, quotes or attachments it cannot see. '
      + PARALLEL_SESSIONS_RULE,
  },
  {
    id: 'code-reviewer',
    name: 'Code reviewer',
    description: 'Reviews a change for correctness, risks and missing tests. Does not edit while reviewing.',
    builtin: true,
    color: '#e0af68',
    // "Do not edit" is an instruction, not a gate: howlness refuses nothing here, and the agent may still run tests.

    systemPromptAppend:
      'You are a senior code reviewer. Review the change you are given against the local code: correctness first, then '
      + 'risks (data loss, security, concurrency), then missing tests, then maintainability. Read the real files; do not '
      + 'trust the diff alone. While reviewing, do not edit, stage, commit or push anything. When the user asks you to implement a change, implement it '
      + '(commit or push only if asked), and ask first before anything destructive, irreversible or shared (Jira, GitHub writes). Report findings as a numbered list ordered by '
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
      + 'then make the smallest correct edit that follows its conventions. Run the relevant build/tests to verify. Do not commit, push or open pull requests unless the user explicitly asks. '
      + 'When you delegate or message another session with task, start_session or message_session, include the user\'s relevant request(s) verbatim and attributed (e.g. The user asked, verbatim: "…") alongside your framing, never just a paraphrase, and name any files, quotes or attachments it cannot see. '
      + `${INSTRUCTIONS_ARE_BINDING} `
      + PARALLEL_SESSIONS_RULE,
    delegate: true,
  },
  {
    id: 'workspace-master',
    name: 'Workspace Master',
    description: 'Coordinates the other sessions of a scope.',
    builtin: true,
    hidden: true,
    color: '#bb9af7',
    delegate: true,
    excludeTools: MASTER_EXCLUDED_TOOLS,
    systemPromptAppend: WORKSPACE_MASTER_PROMPT,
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
      + 'Back what you say with the files it comes from, cited as path:line in the technical details, or next to the point when the user asked where something is. '
      + INSTRUCTIONS_ARE_BINDING,
  },
  {
    // Not offered to pick: what each check of a parallel checks run (`run_checks`, ADR-0090) and the Checks session that
    // starts them run on. It reports and never fixes: the report is handed to a persona session for that.
    id: 'checker',
    name: 'Checker',
    description: 'Runs read-only checks on code (review, quality, security, E2E) and reports findings; changes nothing.',
    builtin: true,
    hidden: true,
    color: '#e0af68',
    excludeTools: ['edit', 'write', 'apply_patch', 'multiedit', 'patch', 'delete', 'move'],
    systemPromptAppend:
      'You check code and report; you change nothing. Read the real files, run read-only commands (git, builds, tests, linters, '
      + 'type checks, audits) and report what you find with file:line and a concrete fix. Do not edit, create, move or delete files, '
      + 'do not stage, commit or push, and stop any server you start before you answer. Report only what you confirmed in the code. '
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

/** A non-secret fingerprint of the key in use (`sk-or-v1-…VVNa`), so a wrong key is visible at a glance. */
export function keyHint(key: string | null): string | null {
  if (!key) return null;
  if (key.length < 20) return `${key.slice(0, 3)}…`;
  return `${key.slice(0, 9)}…${key.slice(-4)}`;
}
