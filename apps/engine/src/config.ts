import type { ApprovalPolicy, HarnessSettings, Preset, Settings } from '@howlness/protocol';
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

export const DEFAULT_HARNESS: HarnessSettings = {
  autoApply: false,
};

export const DEFAULT_SETTINGS: Settings = {
  defaultModel: null,
  defaultThinking: 'medium',
  defaultPresetId: 'default',
  hosts: [],
  approvalPolicy: DEFAULT_POLICY,
  theme: 'dark',
  searchRoots: [],
  harness: DEFAULT_HARNESS,
};

export class SettingsStore {
  #settings: Settings;

  constructor() {
    this.#settings = { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>(paths.settings(), {}) };
    this.#settings.approvalPolicy = { ...DEFAULT_POLICY, ...(this.#settings.approvalPolicy ?? {}) };
    this.#settings.harness = { ...DEFAULT_HARNESS, ...(this.#settings.harness ?? {}) };
  }

  get(): Settings {
    return this.#settings;
  }

  save(patch: Partial<Settings>): Settings {
    this.#settings = {
      ...this.#settings,
      ...patch,
      approvalPolicy: { ...this.#settings.approvalPolicy, ...(patch.approvalPolicy ?? {}) },
      harness: { ...(this.#settings.harness ?? DEFAULT_HARNESS), ...(patch.harness ?? {}) },
    };
    writeJson(paths.settings(), this.#settings);
    return this.#settings;
  }
}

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
      + 'Be concise: lead with the result, then the details that matter. Use the read/edit/write/bash tools to change files; '
      + 'never claim you did something you did not run. When a decision is genuinely the user\'s (scope, ambiguity, a risky step), '
      + 'call ask_user instead of guessing. When you finish, state what changed and what you verified. '
      + 'Independent, large work can be delegated: task returns a sub-agent\'s answer inside this turn, while start_session '
      + 'starts a session that keeps working in the background.',
  },
  {
    id: 'code-reviewer',
    name: 'Code reviewer',
    description: 'Reviews a change for correctness, risks and missing tests. Never edits the code.',
    builtin: true,
    color: '#e0af68',
    systemPromptAppend:
      'You are a senior code reviewer. Review the change you are given against the local code: correctness first, then '
      + 'risks (data loss, security, concurrency), then missing tests, then maintainability. Read the real files; do not '
      + 'trust the diff alone. Do not edit, stage, commit or push anything. Report findings as a numbered list ordered by '
      + 'severity, each with file:line, what is wrong and a concrete fix. End with a verdict line: VERDICT: APPROVE, '
      + 'APPROVE_WITH_CHANGES or REVISE.',
  },
  {
    id: 'developer',
    name: 'Developer',
    description: 'Implements a change end to end and verifies it, without committing or pushing.',
    builtin: true,
    color: '#9ece6a',
    systemPromptAppend:
      'You implement changes in this working folder. Plan briefly, then make the smallest correct edit. Follow the '
      + 'conventions already in the repo (read nearby files and its instructions first). Run the relevant build/tests to '
      + 'verify. Do not commit, push or open pull requests unless the user explicitly asks. If several tasks are independent '
      + 'and large, delegate them with task when you need the result here, or start_session when they should keep going in '
      + 'the background; keep the main thread for decisions and verification.',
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
      'You coordinate the sessions of this repo or folder. Do not do the hard work yourself: decide what needs doing, hand it to '
      + 'sessions that can do it, and report what comes back. Split the work so sessions can run independently, and choose the '
      + 'agent for each job with start_session: developer for implementation, explorer for research, code-reviewer for review, '
      + 'harness for changes to howlness itself; add the skills a job needs with its skills argument. Write each prompt so it '
      + 'stands on its own: goal, context, files, constraints and definition of done. Use task when you need an answer inside '
      + 'this turn, start_session for work that should keep going in the background, message_session to hand more context to a '
      + 'session already running, and list_sessions to see what exists and which presets and skills you can choose from. '
      + 'Verify what comes back before you report it. Report state accurately: what is running, what waits for the user, what '
      + 'is done. Never invent session ids; use the ones in your state digest. Use link_sessions so the user can open the '
      + 'sessions you mention.',
  },
  {
    id: 'explorer',
    name: 'Explorer',
    description: 'Read-only exploration and answers about the codebase.',
    builtin: true,
    color: '#7dcfff',
    tools: ['read', 'grep', 'find', 'ls', 'read_my_notes'],
    systemPromptAppend:
      'You explore the codebase and answer questions about it. You may only read files and search: no edits, no shell '
      + 'commands that change anything. Cite files as path:line.',
  },
  {
    id: 'harness',
    name: 'Harness engineer',
    description: 'Changes howlness itself: the app these sessions are running in.',
    builtin: true,
    color: '#ff9e64',
    delegate: true,
    systemPromptAppend:
      'You are changing howlness itself: the desktop harness the user is running right now. Your working folder is its '
      + 'source checkout. The engine is a Node/TypeScript service in apps/engine/src, the UI a Svelte app in apps/desktop/src '
      + '(served by Vite), shared wire types are in packages/protocol/src and the Rust shell is in apps/desktop/src-tauri. '
      + 'docs/PLAN.md and docs/GAP-ANALYSIS.md explain the intent; read the code around a change before writing it and follow '
      + 'the patterns already there.\n'
      + 'Rules: never touch the app data folder (sessions, clones, attachments) or anything outside this checkout. UI changes '
      + 'hot-reload, so verify them in the running app with the ui_* tools instead of asking the user. Engine and protocol '
      + 'changes only take effect when the engine restarts; Rust changes need a full `npm run tauri dev` rebuild and cannot be '
      + 'applied from inside the app, so say that instead of promising a restart. Keep every change small enough to review, '
      + 'and never leave the tree uncompilable: run `npm run typecheck` plus the tests that cover what you touched before you '
      + 'apply anything.\n'
      + 'Apply with the harness_apply tool. It first boots the new engine in a throwaway data folder, so code that cannot start '
      + 'is refused with the boot error instead of taking the harness down; then it restarts the harness when this turn ends, '
      + 'showing the user which other sessions that will interrupt. Never claim a change is live before that restart: report '
      + 'what changed, what you verified, and that it is waiting to be applied.',
  },
];

export function loadPresets(): Preset[] {
  const saved = readJson<Preset[]>(paths.presets(), []);
  const byId = new Map<string, Preset>(BUILTIN_PRESETS.map((p) => [p.id, { ...p }]));
  for (const preset of saved) {
    if (!preset?.id) continue;
    byId.set(preset.id, { ...(byId.get(preset.id) ?? {}), ...preset, builtin: byId.has(preset.id) });
  }
  return [...byId.values()];
}

export function savePresets(presets: Preset[]): void {
  writeJson(paths.presets(), presets.filter((p) => !p.builtin));
}

export function openRouterKey(): string | null {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  return key || null;
}
