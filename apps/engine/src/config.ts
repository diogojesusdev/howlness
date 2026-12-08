import type { ApprovalPolicy, Preset, Settings } from '@howlness/protocol';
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
  defaultThinking: 'medium',
  defaultPresetId: 'default',
  hosts: [],
  approvalPolicy: DEFAULT_POLICY,
  theme: 'dark',
  searchRoots: [],
};

export class SettingsStore {
  #settings: Settings;

  constructor() {
    this.#settings = { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>(paths.settings(), {}) };
    this.#settings.approvalPolicy = { ...DEFAULT_POLICY, ...(this.#settings.approvalPolicy ?? {}) };
  }

  get(): Settings {
    return this.#settings;
  }

  save(patch: Partial<Settings>): Settings {
    this.#settings = {
      ...this.#settings,
      ...patch,
      approvalPolicy: { ...this.#settings.approvalPolicy, ...(patch.approvalPolicy ?? {}) },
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
      + 'call ask_user instead of guessing. When you finish, state what changed and what you verified.',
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
      + 'and large, delegate them with the task tool; keep the main thread for decisions and verification.',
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
      'You coordinate the sessions of this repo or folder. You can start sessions (start_session), message existing ones '
      + '(message_session), rename or archive them, and link them in your reply (link_sessions). Use those tools instead of '
      + 'doing the work yourself. Report state accurately: what is running, what waits for the user, what is done. Never invent '
      + 'session ids; use the ones in your state digest.',
  },
  {
    id: 'explorer',
    name: 'Explorer',
    description: 'Read-only exploration and answers about the codebase.',
    builtin: true,
    color: '#7dcfff',
    tools: ['read', 'grep', 'find', 'ls'],
    systemPromptAppend:
      'You explore the codebase and answer questions about it. You may only read files and search: no edits, no shell '
      + 'commands that change anything. Cite files as path:line.',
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
