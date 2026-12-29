/**
 * Next-step actions: what an agent may propose under its reply, and what each proposal means.
 *
 * howlness defines the possible actions here (a registry of kinds with typed params); the agent only picks from it.
 * The engine validates a proposal against the registry before it becomes buttons, the UI runs one only on a click.
 * `resolveNextAction` turns a validated action into an *effect* the UI performs with its normal calls, so a proposal
 * can never do more than the user could do by hand: commits, pushes and PRs are prompts to the agent (its own
 * approval rules apply), sessions start with the user's picks, and links open only http(s).
 *
 * To add an action: add its kind to `NEXT_ACTION_SPECS`, a case to `resolveNextAction`, and the UI runs it through
 * the effect it resolves to (add an effect only when no existing one fits). See docs/NEXT-ACTIONS.md.
 */

import { CAPABILITY_STATES, CAPABILITY_TARGETS, type CapabilityTarget } from './capabilities.js';

export type NextActionParamType = 'string' | 'boolean' | 'enum';

export interface NextActionParam {
  type: NextActionParamType;
  required?: boolean;
  /** Longest accepted string. */
  max?: number;
  /** Accepted values of an `enum`. */
  values?: readonly string[];
  description: string;
}

export interface NextActionSpec {
  /** Button label when the agent gave none. */
  label: string;
  /** Icon from the UI's icon vocabulary. */
  icon: string;
  /** What it does, for the tool description and the button tooltip. */
  summary: string;
  params: Record<string, NextActionParam>;
  /** Not offered through `suggest_next_steps`: another tool makes these steps, after its own checks. */
  internal?: boolean;
}

/** Checks a session may propose to run; the agent finds the project's real command (package.json, AGENTS.md). */
export const NEXT_ACTION_CHECKS = ['verify', 'test', 'typecheck', 'build', 'lint'] as const;
export type NextActionCheck = (typeof NEXT_ACTION_CHECKS)[number];

const PROMPT_MAX = 4000;

const CHANGE_PARAM = {
  change: { type: 'string', max: 120, description: 'The change id; default: the change of this session.' },
} as const;

/** The OpenSpec stage actions: the registry kind, and the stage name `startStage` takes. 'next' is the recommended one. */
export const OPENSPEC_STAGE_ACTIONS = {
  openspec_apply: 'Apply',
  openspec_update_change: 'Update change',
  openspec_code_review: 'Code review',
  openspec_code_quality: 'Code quality',
  openspec_code_security: 'Code security',
  openspec_review: 'Review',
  openspec_open_pr: 'Open PR',
  openspec_sonarqube: 'SonarQube',
  openspec_next_stage: 'next',
} as const;
export type OpenSpecStageActionKind = keyof typeof OPENSPEC_STAGE_ACTIONS;

const NOTES_PARAM = {
  notes: { type: 'string', max: 2000, description: 'Scope or instructions for the stage, e.g. only the uncommitted changes, or one repo; shown prefilled in the stage composer.' },
} as const;

function stageSpec(label: string, icon: string, summary: string) {
  return { label, icon, summary, params: { ...CHANGE_PARAM, ...NOTES_PARAM } };
}

export const NEXT_ACTION_SPECS = {
  send_prompt: {
    label: 'Continue',
    icon: 'arrow-right',
    summary: 'Send a prompt to this session (the generic escape hatch: use a specific action when one fits).',
    params: { prompt: { type: 'string', required: true, max: PROMPT_MAX, description: 'The prompt text (required for send_prompt and start_session); put it inside "action" as action.prompt.' } },
  },
  start_session: {
    label: 'Start a session',
    icon: 'plus',
    summary: 'Start a new session in this workspace with a prompt.',
    params: {
      prompt: { type: 'string', required: true, max: PROMPT_MAX, description: 'The prompt text (required); put it inside "action" as action.prompt.' },
      title: { type: 'string', max: 80, description: 'Short session name.' },
      model: { type: 'string', max: 120, description: 'Model reference (as list_sessions prints it); default: the user\'s pick.' },
      preset: { type: 'string', max: 60, description: 'Agent preset id.' },
      worktree: { type: 'boolean', description: 'Work in its own git worktree.' },
    },
  },
  openspec_stage: {
    label: 'Start a stage',
    icon: 'play',
    summary: 'Start an OpenSpec stage (apply, review, …) of a change in a new session.',
    params: {
      stage: { type: 'string', required: true, max: 60, description: 'Stage name, e.g. apply.' },
      change: { type: 'string', max: 120, description: 'The change id; default: the change of this session.' },
      ...NOTES_PARAM,
    },
  },
  run_check: {
    label: 'Run a check',
    icon: 'check',
    summary: 'Ask this session to run one of the project\'s checks and report the result.',
    params: { check: { type: 'enum', required: true, values: NEXT_ACTION_CHECKS, description: 'Which check.' } },
  },
  commit_and_push: {
    label: 'Commit and push',
    icon: 'git-commit',
    summary: 'Ask this session to commit its changes and push the branch (never the default branch, never forced).',
    params: { message: { type: 'string', max: 200, description: 'Commit subject, when you have one.' } },
  },
  open_pr: {
    label: 'Open a pull request',
    icon: 'git-pull-request',
    summary: 'Ask this session to open a pull request for its branch.',
    params: {
      title: { type: 'string', max: 200, description: 'PR title, when you have one.' },
      draft: { type: 'boolean', description: 'Open it as a draft.' },
    },
  },
  open_session: {
    label: 'Open a session',
    icon: 'message-square',
    summary: 'Open another session of this workspace.',
    params: { session_id: { type: 'string', required: true, max: 80, description: 'Full session id.' } },
  },
  send_message: {
    label: 'Message a session',
    icon: 'send',
    summary: 'Send a message to another session of this workspace.',
    params: {
      session_id: { type: 'string', required: true, max: 80, description: 'Full session id.' },
      text: { type: 'string', required: true, max: PROMPT_MAX, description: 'The message.' },
    },
  },
  openspec_apply: stageSpec('Apply', 'play', 'Start the Apply stage: implement the change\'s tasks (after the proposal is written and reviewed).'),
  openspec_update_change: stageSpec('Update change', 'rotate-cw', 'Start Update change: bring the proposal and specs in line with code that drifted from them.'),
  openspec_code_review: stageSpec('Code review', 'search', 'Start a Code review of the change\'s code in a fresh session; it only reports.'),
  openspec_code_quality: stageSpec('Code quality', 'sparkles', 'Start Code quality: run the repo\'s linters and tests and report what the change introduced; it changes nothing.'),
  openspec_code_security: stageSpec('Code security', 'shield-alert', 'Start Code security: look for vulnerabilities the change introduced (injection, secrets, unsafe input, auth); it only reports.'),
  openspec_checks: {
    label: 'Run checks',
    icon: 'list-checks',
    summary: 'Run several checks of a change at once (Code review, Code quality, Code security, E2E Validation or a custom check) in one Checks session that writes one combined report.',
    params: {
      checks: { type: 'string', required: true, max: 400, description: 'Comma-separated check names, e.g. "Code review, Code security".' },
      ...CHANGE_PARAM,
      ...NOTES_PARAM,
    },
  },
  openspec_review: stageSpec('Review', 'search', 'Start a review of the change\'s proposal (Propose step) in a fresh session.'),
  openspec_open_pr: stageSpec('Open PR', 'git-pull-request', 'Start the Open PR stage: write the PR description and open the pull request.'),
  openspec_sonarqube: stageSpec('SonarQube', 'shield-check', 'Start the SonarQube analysis of the change (only when the folder turned that check on).'),
  openspec_next_stage: { label: 'Next stage', icon: 'arrow-right', summary: 'Start whichever stage the change panel recommends next (use it when unsure which stage is next).', params: CHANGE_PARAM },
  openspec_relink_services: {
    label: 'Re-link k8s services',
    icon: 'link-2',
    summary: 'Re-link the change\'s approved K8s env cluster settings after a deploy (only targets the user already approved).',
    params: CHANGE_PARAM,
    // Made by the change's own state (the deploy rule), never proposed by a model.
    internal: true,
  },
  openspec_mark_deployed: {
    label: 'Mark as deployed',
    icon: 'upload',
    summary: 'Mark a repo as manually deployed after deploying pushed work (made by the manual deploy rule only).',
    params: {
      ...CHANGE_PARAM,
      repo: { type: 'string', required: true, max: 200, description: 'The repo the deploy fact is about.' },
    },
    internal: true,
  },
  openspec_open_change: {
    label: 'Open the change',
    icon: 'file',
    summary: 'Open the change in the OpenSpec panel (proposal, design, tasks, specs).',
    params: CHANGE_PARAM,
  },
  capability: {
    label: 'Change a setting',
    icon: 'settings',
    summary: 'Switch a skill, MCP server or CLI tool on (made by request_capability only).',
    internal: true,
    params: {
      target: { type: 'enum', required: true, values: CAPABILITY_TARGETS, description: 'cli, skill or mcp.' },
      name: { type: 'string', required: true, max: 120, description: 'The tool, skill or server.' },
      state: { type: 'string', required: true, max: 20, description: 'The state asked for.' },
      scope_id: { type: 'string', required: false, max: 80, description: 'The workspace this change is for; omit for the app-wide setting.' },
    },
  },
  open_url: {
    label: 'Open a link',
    icon: 'external-link',
    summary: 'Open an http(s) link in the browser.',
    params: { url: { type: 'string', required: true, max: 2000, description: 'An http or https URL.' } },
  },
} as const satisfies Record<string, NextActionSpec>;

export type NextActionKind = keyof typeof NEXT_ACTION_SPECS;
export const NEXT_ACTION_KINDS = Object.keys(NEXT_ACTION_SPECS) as NextActionKind[];
/** The kinds `suggest_next_steps` offers (the others come from other tools). */
export const OFFERED_ACTION_KINDS = NEXT_ACTION_KINDS.filter((kind) => !(NEXT_ACTION_SPECS[kind] as NextActionSpec).internal);

/** A validated action: its kind plus the params the registry lists for it (strings and booleans only). */
export type NextAction =
  | { kind: 'send_prompt'; prompt: string }
  | { kind: 'start_session'; prompt: string; title?: string; model?: string; preset?: string; worktree?: boolean }
  | { kind: 'openspec_stage'; stage: string; change?: string; notes?: string }
  | { kind: 'run_check'; check: NextActionCheck }
  | { kind: 'commit_and_push'; message?: string }
  | { kind: 'open_pr'; title?: string; draft?: boolean }
  | { kind: 'open_session'; session_id: string }
  | { kind: 'send_message'; session_id: string; text: string }
  | { kind: Exclude<OpenSpecStageActionKind, 'openspec_next_stage'>; change?: string; notes?: string }
  | { kind: 'openspec_checks'; checks: string; change?: string; notes?: string }
  | { kind: 'openspec_next_stage' | 'openspec_open_change' | 'openspec_relink_services'; change?: string }
  | { kind: 'openspec_mark_deployed'; repo: string; change?: string }
  | { kind: 'capability'; target: CapabilityTarget; name: string; state: string; scope_id?: string }
  | { kind: 'open_url'; url: string };

/** Whether a kind only makes sense inside an OpenSpec folder (it needs the OpenSpec panel and a change). */
export const isOpenSpecAction = (kind: string): boolean => kind.startsWith('openspec_');

/** Most steps one `suggest_next_steps` call may show. */
export const MAX_NEXT_STEPS = 4;

/** Longest hint a step keeps: one plain sentence under its label. */
export const NEXT_STEP_HINT_MAX = 140;

/** Longest group name a step keeps: the decision it is one option of. */
export const NEXT_STEP_GROUP_MAX = 40;

export type NextActionResult = { ok: true; action: NextAction } | { ok: false; error: string };

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** http(s) only: a proposal never opens file:, javascript: or custom-scheme targets. */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Checks `raw` (an object with a `kind` and the params of that kind) against the registry. Unknown params are
 * dropped, empty optional strings are treated as absent, and the error names the kind and the first problem so
 * the model can fix it and call again.
 */
export function parseNextAction(raw: unknown): NextActionResult {
  if (!isRecord(raw)) return { ok: false, error: 'an action must be an object with a "kind" and its parameters, e.g. {"kind":"send_prompt","prompt":"do the work"}' };
  const kind = raw.kind;
  if (typeof kind !== 'string' || !(kind in NEXT_ACTION_SPECS)) {
    return { ok: false, error: `unknown action kind ${JSON.stringify(kind)}; kinds: ${OFFERED_ACTION_KINDS.join(', ')}` };
  }
  const spec: NextActionSpec = NEXT_ACTION_SPECS[kind as NextActionKind];
  const fail = (message: string): NextActionResult => ({ ok: false, error: `${kind}: ${message} (${actionFields(kind, spec, raw)})` });
  const out: Record<string, unknown> = { kind };
  for (const [name, param] of Object.entries(spec.params)) {
    const value = raw[name];
    const missing = value === undefined || value === null || (typeof value === 'string' && !value.trim());
    if (missing) {
      if (param.required) return fail(`"${name}" is required`);
      continue;
    }
    if (param.type === 'boolean') {
      if (typeof value !== 'boolean') return fail(`"${name}" must be true or false`);
      out[name] = value;
      continue;
    }
    if (typeof value !== 'string') return fail(`"${name}" must be a string`);
    const text = value.trim();
    if (param.type === 'enum' && !param.values?.includes(text)) {
      return fail(`"${name}" must be one of ${param.values?.join(', ')}`);
    }
    if (param.max && text.length > param.max) return fail(`"${name}" is longer than ${param.max} characters`);
    out[name] = text;
  }
  if (kind === 'open_url' && !isHttpUrl(String(out.url))) return fail('"url" must be an http or https URL');
  if (kind === 'capability' && !CAPABILITY_STATES[out.target as CapabilityTarget].includes(String(out.state))) {
    return fail(`"state" for ${String(out.target)} must be one of ${CAPABILITY_STATES[out.target as CapabilityTarget].join(', ')}`);
  }
  return { ok: true, action: out as unknown as NextAction };
}

/** The fields a kind accepts, and the ones it was given that are not its params, so a model can fix its call. */
function actionFields(kind: string, spec: NextActionSpec, raw: Record<string, unknown>): string {
  const accepted = Object.entries(spec.params).map(([name, param]) => (param.required ? `${name} (required)` : name)).join(', ') || '(none)';
  const unexpected = Object.keys(raw).filter((key) => key !== 'kind' && !(key in spec.params));
  return `accepted fields for ${kind}: ${accepted}${unexpected.length ? `; unexpected fields: ${unexpected.join(', ')}` : ''}`;
}

/** What one click does. The UI maps each effect to the call it already has; nothing here executes. */
export type NextEffect =
  | { type: 'message'; text: string }
  | { type: 'session'; prompt: string; title?: string; model?: string; preset?: string; worktree?: boolean }
  /** `checks` is set for the Checks stage: the checks its one session runs in parallel. */
  | { type: 'stage'; stage: string; change?: string; notes?: string; checks?: string[] }
  /** The stage the change panel recommends next. */
  | { type: 'stage_next'; change?: string }
  | { type: 'open_change'; change?: string }
  /** Re-link the change's approved cluster links (K8s env) after a deploy. */
  | { type: 'relink_services'; change?: string }
  /** Mark a repo of the change as manually deployed after its pushed work went out. */
  | { type: 'mark_deployed'; repo: string; change?: string }
  | { type: 'open_session'; sessionId: string }
  | { type: 'message_session'; sessionId: string; text: string }
  | { type: 'capability'; target: CapabilityTarget; name: string; state: string; scopeId?: string }
  | { type: 'open_url'; url: string };

const CHECK_PROMPT: Record<NextActionCheck, string> = {
  verify: 'Run the full verification of this project (its `verify` script or whatever AGENTS.md / package.json names for it)',
  test: 'Run this project\'s tests',
  typecheck: 'Run this project\'s type check',
  build: 'Run this project\'s build',
  lint: 'Run this project\'s linter',
};

/** The effect of an action. Commits, pushes and PRs are prompts, so they run through the agent and its approvals. */
export function resolveNextAction(action: NextAction): NextEffect {
  switch (action.kind) {
    case 'send_prompt':
      return { type: 'message', text: action.prompt };
    case 'start_session':
      return {
        type: 'session',
        prompt: action.prompt,
        ...(action.title ? { title: action.title } : {}),
        ...(action.model ? { model: action.model } : {}),
        ...(action.preset ? { preset: action.preset } : {}),
        ...(action.worktree ? { worktree: true } : {}),
      };
    case 'openspec_stage':
      return { type: 'stage', stage: action.stage, ...(action.change ? { change: action.change } : {}), ...(action.notes ? { notes: action.notes } : {}) };
    case 'run_check':
      return { type: 'message', text: `${CHECK_PROMPT[action.check]} and report the result. If something fails, show the failure and wait for me: do not change code unless I ask.` };
    case 'commit_and_push':
      return {
        type: 'message',
        text: 'Commit the changes of this session'
          + (action.message ? ` with the message "${action.message}"` : ' with a clear imperative message that says why')
          + ', then push the branch. Never push to the default branch, never force-push, and do not commit secrets or scratch files. '
          + 'If anything looks unexpected (unrelated changes, failing checks), stop and tell me.',
      };
    case 'open_pr':
      return {
        type: 'message',
        text: `Open a ${action.draft ? 'draft ' : ''}pull request for this branch${action.title ? ` titled "${action.title}"` : ''}: `
          + 'push it if needed, write the description from the actual changes, and give me the link.',
      };
    case 'openspec_next_stage':
      return { type: 'stage_next', ...(action.change ? { change: action.change } : {}) };
    case 'openspec_open_change':
      return { type: 'open_change', ...(action.change ? { change: action.change } : {}) };
    case 'openspec_relink_services':
      return { type: 'relink_services', ...(action.change ? { change: action.change } : {}) };
    case 'openspec_mark_deployed':
      return { type: 'mark_deployed', repo: action.repo, ...(action.change ? { change: action.change } : {}) };
    case 'openspec_apply':
    case 'openspec_update_change':
    case 'openspec_code_review':
    case 'openspec_code_quality':
    case 'openspec_code_security':
    case 'openspec_review':
    case 'openspec_open_pr':
    case 'openspec_sonarqube':
      return { type: 'stage', stage: OPENSPEC_STAGE_ACTIONS[action.kind], ...(action.change ? { change: action.change } : {}), ...(action.notes ? { notes: action.notes } : {}) };
    case 'openspec_checks':
      return {
        type: 'stage',
        stage: 'Checks',
        checks: action.checks.split(',').map((name) => name.trim()).filter(Boolean),
        ...(action.change ? { change: action.change } : {}),
        ...(action.notes ? { notes: action.notes } : {}),
      };
    case 'open_session':
      return { type: 'open_session', sessionId: action.session_id };
    case 'send_message':
      return { type: 'message_session', sessionId: action.session_id, text: action.text };
    case 'capability':
      return { type: 'capability', target: action.target, name: action.name, state: action.state, ...(action.scope_id ? { scopeId: action.scope_id } : {}) };
    case 'open_url':
      return { type: 'open_url', url: action.url };
  }
}

/**
 * Two steps that do the same thing get the same key: the same kind and parameters, and an OpenSpec stage the same
 * whether it is named by its typed kind (`openspec_apply`) or by `openspec_stage` with its name.
 */
export function nextActionKey(action: NextAction): string {
  const { kind, ...rest } = action as { kind: string } & Record<string, unknown>;
  const params = Object.keys(rest).sort().map((key) => `${key}=${String(rest[key]).trim().toLowerCase()}`);
  const stage = (OPENSPEC_STAGE_ACTIONS as Record<string, string>)[kind];
  if (stage && kind !== 'openspec_next_stage') return ['openspec_stage', `stage=${stage.toLowerCase()}`, ...params].join('|');
  return [kind, ...params].join('|');
}

/** The default button label of an action. */
export const defaultNextLabel = (action: NextAction): string => {
  if (action.kind === 'run_check') return `Run ${action.check}`;
  if (action.kind === 'openspec_stage') return `Start ${action.stage}`;
  return NEXT_ACTION_SPECS[action.kind].label;
};

/** The JSON-schema `action` property of `suggest_next_steps`, generated from the registry so the two never drift. */
export function nextActionJsonSchema(): Record<string, unknown> {
  const properties: Record<string, unknown> = {
    kind: { type: 'string', enum: OFFERED_ACTION_KINDS, description: 'Which action to run; the other fields in this object are its parameters (see the tool description for the fields each kind takes).' },
  };
  for (const spec of Object.values(NEXT_ACTION_SPECS) as NextActionSpec[]) {
    if (spec.internal) continue;
    for (const [name, param] of Object.entries(spec.params)) {
      if (properties[name]) continue;
      properties[name] = param.type === 'boolean'
        ? { type: 'boolean', description: param.description }
        : { type: 'string', description: param.description, ...(param.values ? { enum: param.values } : {}) };
    }
  }
  return {
    type: 'object',
    description: 'Required. The action and its parameters, e.g. {"kind":"start_session","prompt":"Do the work","title":"Work"}. Put the prompt text in "prompt" (required for send_prompt and start_session); the other fields each kind accepts are listed in the tool description.',
    properties,
    required: ['kind'],
  };
}

/** One line per kind, for the tool description: `kind (param, param?)  summary`. */
export function describeNextActions(): string {
  return (Object.entries(NEXT_ACTION_SPECS) as Array<[string, NextActionSpec]>).filter(([, spec]) => !spec.internal).map(([kind, spec]) => {
    const params = Object.entries(spec.params).map(([name, param]) => (param.required ? name : `${name}?`)).join(', ');
    return `- ${kind} (${params}): ${spec.summary}`;
  }).join('\n');
}
