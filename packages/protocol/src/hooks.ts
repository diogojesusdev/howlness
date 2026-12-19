/**
 * Agentic hooks: user-defined prompts or commands that run at a trigger of a session and may allow, deny, rewrite, redo
 * or act (docs/AGENTIC-HOOKS.md). The catalog below is the one source of what each trigger offers, read by the engine
 * (validation, dispatch) and by Configure's editor (which shows only what fits the chosen triggers).
 */
import type { SessionKind, BackendId, ResourceEditState } from './index.js';

export type HookGroupId = 'session' | 'prompt' | 'tools' | 'output' | 'work' | 'limits' | 'git' | 'time';

export type HookTriggerId =
  | 'session-start'
  | 'session-idle'
  | 'session-end'
  | 'user-prompt'
  | 'before-tool-call'
  | 'approval-requested'
  | 'after-tool-call'
  | 'file-changed'
  | 'before-agent-output'
  | 'after-agent-output'
  | 'plan-changed'
  | 'subagent-start'
  | 'subagent-end'
  | 'artifact-published'
  | 'review-finding'
  | 'openspec-before-step'
  | 'openspec-after-step'
  | 'context-threshold'
  | 'budget'
  | 'error'
  | 'git-before-commit'
  | 'git-before-push'
  | 'git-worktree-created'
  | 'git-branch-changed'
  | 'schedule';

export type HookActionId =
  | 'allow'
  | 'deny'
  | 'ask'
  | 'modify-args'
  | 'rewrite-prompt'
  | 'inject-context'
  | 'edit-result'
  | 'redo'
  | 'rewrite-reply'
  | 'send-message'
  | 'run-command'
  | 'notify'
  | 'write-memory'
  | 'update-todos'
  | 'start-session'
  | 'create-artifact'
  | 'switch-model'
  | 'compact'
  | 'pause'
  | 'retry'
  | 'drop-findings';

/** Trigger-specific filters; the common ones (session kinds, agents, backends, text) apply to every trigger. */
export type HookFilterId =
  | 'tools'
  | 'command'
  | 'paths'
  | 'textMatches'
  | 'idleMinutes'
  | 'minTurnMinutes'
  | 'percent'
  | 'usd'
  | 'credits'
  | 'minutes'
  | 'steps'
  | 'schedule';

export interface HookGroup {
  id: HookGroupId;
  label: string;
  description: string;
}

/** In the order a session meets them: the tab groups hooks this way. */
export const HOOK_GROUPS: readonly HookGroup[] = [
  { id: 'session', label: 'Session', description: 'When a session starts, goes quiet or ends.' },
  { id: 'prompt', label: 'Prompt', description: 'When a message reaches the agent.' },
  { id: 'tools', label: 'Tool calls', description: 'Around every tool the agent runs.' },
  { id: 'output', label: 'Agent output', description: 'When the agent answers.' },
  { id: 'work', label: 'Work', description: 'Plans, sub-agents, artifacts, reviews and OpenSpec steps.' },
  { id: 'limits', label: 'Limits', description: 'Context, cost, time and errors.' },
  { id: 'git', label: 'Git', description: 'Commits, pushes, worktrees and branches.' },
  { id: 'time', label: 'Schedule', description: 'On a timer, or when you press Run now.' },
];

export interface HookTriggerInfo {
  id: HookTriggerId;
  group: HookGroupId;
  label: string;
  description: string;
  /** What a hook on this trigger may do. */
  actions: readonly HookActionId[];
  /** The trigger's own filters, shown in the editor. */
  filters: readonly HookFilterId[];
  /** `{{…}}` names filled for this trigger, besides the `session.*` ones. */
  variables: readonly string[];
  /** The session waits for the hook (its answer can change what happens next). */
  blocking: boolean;
}

const RUN: HookActionId[] = ['run-command', 'notify'];

export const HOOK_TRIGGERS: readonly HookTriggerInfo[] = [
  { id: 'session-start', group: 'session', label: 'Session starts', description: 'Before the first prompt of a session is sent.', actions: ['inject-context', 'write-memory', 'update-todos', ...RUN], filters: [], variables: ['prompt'], blocking: true },
  { id: 'session-idle', group: 'session', label: 'Session goes idle', description: 'A session has done nothing for some minutes after a turn.', actions: ['send-message', 'write-memory', 'start-session', ...RUN], filters: ['idleMinutes'], variables: ['reply'], blocking: false },
  { id: 'session-end', group: 'session', label: 'Session ends', description: 'A session is archived or deleted.', actions: ['write-memory', 'create-artifact', ...RUN], filters: [], variables: ['reply'], blocking: false },
  { id: 'user-prompt', group: 'prompt', label: 'You send a message', description: 'Before the agent sees a message you typed.', actions: ['deny', 'rewrite-prompt', 'inject-context', ...RUN], filters: ['textMatches'], variables: ['prompt'], blocking: true },
  { id: 'before-tool-call', group: 'tools', label: 'Before a tool call', description: 'A tool call is about to run (after the approval policy, before any approval card).', actions: ['allow', 'deny', 'ask', 'modify-args', 'inject-context', ...RUN], filters: ['tools', 'command', 'paths', 'textMatches'], variables: ['tool.name', 'tool.args', 'tool.command', 'tool.paths'], blocking: true },
  { id: 'approval-requested', group: 'tools', label: 'Approval requested', description: 'A tool call is about to ask you for approval.', actions: ['allow', 'deny', 'inject-context', 'notify'], filters: ['tools', 'command', 'paths', 'textMatches'], variables: ['tool.name', 'tool.args', 'tool.command', 'tool.paths'], blocking: true },
  { id: 'after-tool-call', group: 'tools', label: 'After a tool call', description: 'A tool call finished.', actions: ['edit-result', 'inject-context', ...RUN], filters: ['tools', 'command', 'paths', 'textMatches'], variables: ['tool.name', 'tool.args', 'tool.command', 'tool.paths', 'tool.result', 'tool.ok'], blocking: true },
  { id: 'file-changed', group: 'tools', label: 'A file changed', description: 'A tool call wrote or edited a file.', actions: ['inject-context', ...RUN], filters: ['paths'], variables: ['tool.name', 'tool.paths'], blocking: true },
  { id: 'before-agent-output', group: 'output', label: 'Before the answer is final', description: 'The agent ended its turn: check it, send it back, or rewrite what you will see.', actions: ['redo', 'rewrite-reply', 'update-todos', 'write-memory', ...RUN], filters: ['textMatches'], variables: ['prompt', 'reply', 'diff'], blocking: true },
  { id: 'after-agent-output', group: 'output', label: 'After the answer', description: 'The turn is over.', actions: ['send-message', 'write-memory', 'update-todos', 'start-session', 'create-artifact', ...RUN], filters: ['minTurnMinutes', 'textMatches'], variables: ['prompt', 'reply', 'diff', 'turn.minutes'], blocking: false },
  { id: 'plan-changed', group: 'work', label: 'Plan changed', description: 'The goal or the todo list changed.', actions: ['inject-context', ...RUN], filters: [], variables: ['plan'], blocking: false },
  { id: 'subagent-start', group: 'work', label: 'Sub-agent starts', description: 'A session starts a sub-agent.', actions: ['deny', 'inject-context', 'notify'], filters: ['textMatches'], variables: ['subagent.name', 'subagent.task'], blocking: true },
  { id: 'subagent-end', group: 'work', label: 'Sub-agent ends', description: 'A sub-agent finished.', actions: ['inject-context', ...RUN], filters: [], variables: ['subagent.name', 'subagent.task', 'subagent.result'], blocking: false },
  { id: 'artifact-published', group: 'work', label: 'Artifact published', description: 'An agent published a report, plan or spec.', actions: ['inject-context', ...RUN], filters: ['textMatches'], variables: ['artifact.title', 'artifact.text'], blocking: false },
  { id: 'review-finding', group: 'work', label: 'PR review findings', description: 'A pull-request review produced findings.', actions: ['drop-findings', 'notify'], filters: ['textMatches'], variables: ['findings', 'review.title'], blocking: true },
  { id: 'openspec-before-step', group: 'work', label: 'Before an OpenSpec step', description: 'An OpenSpec stage session is about to start.', actions: ['deny', 'inject-context', ...RUN], filters: ['steps'], variables: ['step', 'change'], blocking: true },
  { id: 'openspec-after-step', group: 'work', label: 'After an OpenSpec step', description: 'An OpenSpec stage session ended its turn.', actions: ['inject-context', 'write-memory', ...RUN], filters: ['steps'], variables: ['step', 'change', 'reply'], blocking: false },
  { id: 'context-threshold', group: 'limits', label: 'Context fills up', description: 'The context passes a share of the window.', actions: ['write-memory', 'compact', 'switch-model', 'inject-context', 'notify'], filters: ['percent'], variables: ['context.percent', 'context.used', 'context.size'], blocking: false },
  { id: 'budget', group: 'limits', label: 'Budget passed', description: 'A session costs more than an amount, or a turn runs longer than some minutes.', actions: ['pause', 'switch-model', 'notify'], filters: ['usd', 'credits', 'minutes'], variables: ['session.costUsd', 'session.credits', 'turn.minutes'], blocking: false },
  { id: 'error', group: 'limits', label: 'A turn failed', description: 'A turn failed after the engine\'s own retries.', actions: ['retry', 'switch-model', ...RUN], filters: ['textMatches'], variables: ['error'], blocking: false },
  { id: 'git-before-commit', group: 'git', label: 'Before a commit', description: 'A session\'s shell runs git commit.', actions: ['deny', 'inject-context', ...RUN], filters: ['command'], variables: ['tool.command', 'diff'], blocking: true },
  { id: 'git-before-push', group: 'git', label: 'Before a push', description: 'A session\'s shell runs git push.', actions: ['deny', ...RUN], filters: ['command'], variables: ['tool.command'], blocking: true },
  { id: 'git-worktree-created', group: 'git', label: 'Worktree created', description: 'A session got a worktree of its own.', actions: [...RUN], filters: [], variables: ['session.branch'], blocking: false },
  { id: 'git-branch-changed', group: 'git', label: 'Branch changed', description: 'A session\'s checkout moved to another branch.', actions: ['inject-context', ...RUN], filters: [], variables: ['branch.from', 'branch.to'], blocking: false },
  { id: 'schedule', group: 'time', label: 'On a schedule', description: 'Every few minutes, daily, weekly, or when you press Run now.', actions: ['write-memory', 'start-session', 'create-artifact', ...RUN], filters: ['schedule'], variables: ['now'], blocking: false },
];

export interface HookActionInfo {
  id: HookActionId;
  label: string;
  description: string;
  /** Only a hook model can take it (it needs text the model writes): a hook with no prompt cannot. */
  needsModel: boolean;
}

export const HOOK_ACTIONS: readonly HookActionInfo[] = [
  { id: 'allow', label: 'Allow', description: 'Run the call without an approval card.', needsModel: false },
  { id: 'deny', label: 'Deny', description: 'Refuse it; the agent is told why.', needsModel: false },
  { id: 'ask', label: 'Ask me', description: 'Show an approval card even where the policy would allow.', needsModel: false },
  { id: 'modify-args', label: 'Change the call', description: 'Change the tool call\'s arguments before it runs.', needsModel: true },
  { id: 'rewrite-prompt', label: 'Rewrite the message', description: 'Replace your message before the agent sees it.', needsModel: true },
  { id: 'inject-context', label: 'Add a note', description: 'Give the agent a note it reads with its next request.', needsModel: false },
  { id: 'edit-result', label: 'Edit the result', description: 'Change the tool result the agent sees.', needsModel: true },
  { id: 'redo', label: 'Send it back', description: 'Make the agent continue with feedback before its answer is final.', needsModel: true },
  { id: 'rewrite-reply', label: 'Rewrite the answer', description: 'Replace the answer you see; the original stays one click away.', needsModel: true },
  { id: 'send-message', label: 'Send a message', description: 'Send the session a message, which starts a turn.', needsModel: false },
  { id: 'run-command', label: 'Run a command', description: 'Run a shell command in the session\'s folder.', needsModel: false },
  { id: 'notify', label: 'Notify me', description: 'Desktop notification and a toast.', needsModel: false },
  { id: 'write-memory', label: 'Remember', description: 'Save a line to the workspace\'s agent memory.', needsModel: false },
  { id: 'update-todos', label: 'Add todos', description: 'Add items to the session\'s todo list.', needsModel: false },
  { id: 'start-session', label: 'Start a session', description: 'Start a new session in the same workspace.', needsModel: false },
  { id: 'create-artifact', label: 'Publish an artifact', description: 'Publish the hook\'s answer as an artifact.', needsModel: true },
  { id: 'switch-model', label: 'Switch model', description: 'Put the session on another model from its next request.', needsModel: false },
  { id: 'compact', label: 'Compact', description: 'Compact the session\'s context now.', needsModel: false },
  { id: 'pause', label: 'Stop the turn', description: 'Stop the running turn.', needsModel: false },
  { id: 'retry', label: 'Retry', description: 'Retry the failed turn once.', needsModel: false },
  { id: 'drop-findings', label: 'Drop findings', description: 'Remove the review findings the hook names.', needsModel: true },
];

export interface HookFilterInfo {
  id: HookFilterId;
  label: string;
  description: string;
  kind: 'list' | 'text' | 'number' | 'schedule';
}

export const HOOK_FILTERS: readonly HookFilterInfo[] = [
  { id: 'tools', label: 'Tools', description: 'Tool names; * matches any part (mcp__github__*).', kind: 'list' },
  { id: 'command', label: 'Command', description: 'A shell command pattern; * matches anything (git commit*).', kind: 'text' },
  { id: 'paths', label: 'Paths', description: 'File globs the call touches (src/**/*.ts).', kind: 'list' },
  { id: 'textMatches', label: 'Text matches', description: 'A regular expression the trigger\'s text must match.', kind: 'text' },
  { id: 'idleMinutes', label: 'Idle minutes', description: 'How long the session must have been idle.', kind: 'number' },
  { id: 'minTurnMinutes', label: 'Turn longer than (min)', description: 'Only after turns that ran at least this long.', kind: 'number' },
  { id: 'percent', label: 'Context %', description: 'Fires once each time the context passes this share.', kind: 'number' },
  { id: 'usd', label: 'Cost (USD)', description: 'Fires once when the session costs more than this.', kind: 'number' },
  { id: 'credits', label: 'Copilot credits', description: 'Fires once when the session spends more credits than this.', kind: 'number' },
  { id: 'minutes', label: 'Turn minutes', description: 'Fires once when one turn runs longer than this.', kind: 'number' },
  { id: 'steps', label: 'OpenSpec steps', description: 'Stage names (propose, apply, verify, archive…); empty means all.', kind: 'list' },
  { id: 'schedule', label: 'Schedule', description: 'Every N minutes, daily at a time, or weekly.', kind: 'schedule' },
];

/** The `{{…}}` names every trigger has. */
export const HOOK_SESSION_VARIABLES = [
  'session.id', 'session.title', 'session.kind', 'session.cwd', 'session.branch', 'session.repo', 'session.workspace',
  'session.agent', 'session.model', 'session.backend', 'session.costUsd', 'session.minutes', 'trigger', 'hook.name',
] as const;

export type HookSessionKind = SessionKind | 'subagent';
export const HOOK_SESSION_KINDS: readonly HookSessionKind[] = ['work', 'review', 'workspace-master', 'temporary', 'subagent'];

export interface HookSchedule {
  /** Every this many minutes (at least 5). */
  everyMinutes?: number;
  /** `HH:MM`, local time: daily, or weekly with `day`. */
  at?: string;
  /** 0 = Sunday … 6 = Saturday; with `at`. */
  day?: number;
}

export interface HookTriggerSpec {
  on: HookTriggerId;
  tools?: string[];
  command?: string;
  paths?: string[];
  textMatches?: string;
  idleMinutes?: number;
  minTurnMinutes?: number;
  percent?: number;
  usd?: number;
  credits?: number;
  minutes?: number;
  steps?: string[];
  schedule?: HookSchedule;
}

export interface HookWhen {
  sessionKinds?: HookSessionKind[];
  /** Agent (preset) ids. */
  agents?: string[];
  backends?: BackendId[];
  /** A regular expression the trigger's main text must match (tool args, prompt, reply…). */
  textMatches?: string;
}

export type HookScopeMode = 'all' | 'include' | 'exclude';

export interface HookScope {
  mode: HookScopeMode;
  /** `host/owner/name`; every clone and worktree of the repo matches. */
  repos?: string[];
  /** Absolute folders; a session inside one matches. */
  folders?: string[];
  /** Sessions with no workspace count (true unless set). */
  noWorkspace?: boolean;
}

/** `none`: no tools (one model call). `read-only`: reads the session's folder. `session`: the session's folder and approval mode. */
export type HookTools = 'none' | 'read-only' | 'session';

export interface HookDefinition {
  name: string;
  description?: string;
  enabled: boolean;
  triggers: HookTriggerSpec[];
  when?: HookWhen;
  actions: HookActionId[];
  scope: HookScope;
  /** The prompt (the file's body). Empty: the hook takes its actions as written, with no model. */
  prompt: string;
  /** Static texts for hooks without a prompt (and defaults for those with one). */
  reason?: string;
  context?: string;
  notify?: string;
  message?: string;
  memory?: string;
  todos?: string[];
  /** For run-command. */
  command?: string;
  /** For switch-model. */
  switchTo?: string;
  /** `auto` or a model reference (`provider/id`, `copilot/id`). */
  model: string;
  effort: string;
  contextLimit: number;
  agent?: string | null;
  tools: HookTools;
  timeoutSec: number;
  maxRedo: number;
  priority: number;
  /** How the hook runs; `auto` (unset) picks from the prompt and tools (`resolveRunAs`). */
  runAs?: HookRunAs;
  /** Whether the session waits for it; `auto` (unset) waits only when it can change what happens next. */
  wait?: HookWait;
  /** How often it fires in one session; `always` when unset. */
  frequency?: HookFrequency;
  /** For `frequency: every-n`: fires on the 1st, (N+1)th, … matching event. */
  everyN?: number;
}

/** Where a listed hook comes from: the user's folder, or the hooks howlness ships (all off until switched on). */
export type HookOrigin = 'user' | 'builtin';

/** Which sessions a shipped hook is meant for. */
export type HookTag = 'any session' | 'coding' | 'openspec';

/** One hook as Configure lists it. */
export interface HookInfo extends HookDefinition {
  /** The file name without `.hook.md`. */
  id: string;
  path: string;
  /** What is wrong with the file (it is not run while there are errors). */
  errors: string[];
  /** The last time it ran, and how. */
  lastRun?: HookRunSummary | null;
  /** `user` when unset. */
  origin?: HookOrigin;
  /** A user hook with the id of a shipped hook: it replaces the shipped one. */
  overrides?: boolean;
  /** A shipped hook the user has copied: their copy runs instead. */
  shadowed?: boolean;
  /** Shipped hooks: who it is for. */
  tag?: HookTag;
  /** A shipped hook the user changed (their copy), or one they reverted whose edit can be restored. */
  edit?: ResourceEditState;
}

/**
 * How a hook runs. `inline` sends its fixed texts (no model); `self-check` hands the prompt to the session's own agent
 * as a reminder; `self-check-wait` does the same but holds the session until the agent has dealt with it;
 * `context-check` is one side call with the session's conversation; `oneshot` one call with the trigger's values;
 * `session` a hidden session with tools.
 */
export type HookRunAs = 'auto' | 'inline' | 'oneshot' | 'session' | 'self-check' | 'self-check-wait' | 'context-check';
export type HookMode = Exclude<HookRunAs, 'auto'>;
export type HookWait = 'auto' | 'yes' | 'no';
export type HookFrequency = 'always' | 'once-per-turn' | 'once-per-session' | 'every-n';

export interface HookRunModeInfo {
  id: HookMode;
  /** The card title. */
  label: string;
  /** One plain line: what happens. */
  summary: string;
  /** Cost and delay, in words. */
  cost: string;
  /** Needs a prompt (the text the model or the agent reads). */
  needsPrompt: boolean;
  /** It only advises: its answer cannot refuse, allow or rewrite anything. */
  advisory: boolean;
}

/** The run modes, cheapest first, with the words the editor shows on each card. */
export const HOOK_RUN_MODES: readonly HookRunModeInfo[] = [
  { id: 'inline', label: 'Reminder', summary: 'No model. The hook\'s fixed texts, with the values filled in, go straight to the agent (or to you).', cost: 'Free, instant', needsPrompt: false, advisory: false },
  { id: 'self-check', label: 'Ask the agent', summary: 'The prompt goes to the session\'s own agent as a reminder note. It cannot refuse or rewrite anything, and the session never waits for it.', cost: 'A few tokens of the session model; no wait', needsPrompt: true, advisory: true },
  { id: 'self-check-wait', label: 'Ask the agent and wait', summary: 'Like Ask the agent, but the agent must deal with it before it goes on: a tool call is held back once with the reminder, an answer is sent back once. On PI a reminder on other moments is steered into the running turn.', cost: 'A few tokens of the session model; one extra step', needsPrompt: true, advisory: true },
  { id: 'context-check', label: 'Context check', summary: 'One call to the hook model that also reads the session\'s recent conversation, so it judges with context. No tools, no new session. PI models only: on Copilot it runs as a Quick check.', cost: 'Small model plus context; about 2–5 s', needsPrompt: true, advisory: false },
  { id: 'oneshot', label: 'Quick check', summary: 'One call to the hook model with the trigger\'s values, no tools. On Copilot it runs in a hidden session.', cost: 'Small model; about 1–3 s', needsPrompt: true, advisory: false },
  { id: 'session', label: 'Full check', summary: 'A hidden session with the hook\'s tools: it can read files and run commands before it answers.', cost: 'Slowest; tools and a transcript', needsPrompt: true, advisory: false },
];

export const hookRunMode = (id: string): HookRunModeInfo | undefined => HOOK_RUN_MODES.find((mode) => mode.id === id);

export const HOOK_FREQUENCIES: ReadonlyArray<{ id: HookFrequency; label: string }> = [
  { id: 'always', label: 'Every time' },
  { id: 'once-per-turn', label: 'Once per turn' },
  { id: 'once-per-session', label: 'Once per session' },
  { id: 'every-n', label: 'Every Nth time' },
];

/** The mode a hook runs in: its `runAs`, or for `auto` no prompt → Reminder, no tools → Quick check, else Full check. */
export function resolveRunAs(hook: Pick<HookDefinition, 'runAs' | 'prompt' | 'tools'>): HookMode {
  if (hook.runAs && hook.runAs !== 'auto') return hook.runAs;
  if (!hook.prompt?.trim()) return 'inline';
  return hook.tools === 'none' ? 'oneshot' : 'session';
}

/** Actions that change what happens next, so the session must wait for them. */
const BLOCKING_ACTIONS = new Set<HookActionId>(['allow', 'deny', 'ask', 'modify-args', 'rewrite-prompt', 'rewrite-reply', 'edit-result', 'redo', 'drop-findings']);

/** Whether an action changes what happens next on this trigger (a command before a commit must finish first). */
export function isBlockingAction(action: HookActionId, trigger: HookTriggerId): boolean {
  if (BLOCKING_ACTIONS.has(action)) return true;
  return action === 'run-command' && !!hookTrigger(trigger)?.blocking;
}

/** Whether the session waits for this hook on this trigger. */
export function hookWaits(hook: Pick<HookDefinition, 'runAs' | 'prompt' | 'tools' | 'wait' | 'actions'>, trigger: HookTriggerId): boolean {
  const info = hookTrigger(trigger);
  if (!info?.blocking) return false;
  const mode = resolveRunAs(hook);
  if (mode === 'self-check') return false;
  if (mode === 'self-check-wait') return true;
  if (hook.wait === 'yes') return true;
  if (hook.wait === 'no') return false;
  return hook.actions.some((action) => isBlockingAction(action, trigger));
}

export const HOOK_DEFAULTS = {
  model: 'auto',
  effort: 'low',
  contextLimit: 64_000,
  tools: 'none' as HookTools,
  timeoutSec: 60,
  maxRedo: 2,
  priority: 0,
} as const;

/** What a hook model answers with (one JSON object). Fields its hook's actions do not allow are ignored. */
export interface HookDecision {
  decision?: 'allow' | 'deny' | 'ask' | 'modify-args' | 'rewrite-prompt' | 'redo' | 'rewrite-reply' | 'edit-result' | 'none';
  reason?: string;
  text?: string;
  args?: Record<string, unknown>;
  context?: string;
  notify?: string;
  memory?: string;
  todos?: string[];
  message?: string;
  model?: string;
  drop?: string[];
}

export type HookOutcomeKind = 'allowed' | 'denied' | 'asked' | 'changed' | 'redo' | 'rewritten' | 'noted' | 'acted' | 'nothing' | 'skipped' | 'failed';

/** One hook that ran at a trigger, as the chat row shows it. */
export interface HookRunSummary {
  runId: string;
  hookId: string;
  name: string;
  trigger: HookTriggerId;
  outcome: HookOutcomeKind;
  /** One line: the reason, the note, or why it failed. */
  detail?: string;
  durationMs: number;
  at: string;
  /** `running` while the hook runs (the chat row shows a live timer); `done` when unset. */
  state?: 'running' | 'done';
  startedAt?: string;
  runAs?: HookMode;
  /** The session waited for it. */
  waited?: boolean;
  /** A dry run (Try it): nothing it decided was applied. */
  dry?: boolean;
  /** The hidden session this run used, once it has one: the chat row opens it (no rail row has it). */
  childSessionId?: string | null;
}

/** The whole record of one hook run, for the inspect dialog. */
export interface HookRunRecord extends HookRunSummary {
  sessionId: string | null;
  scopeId: string | null;
  model: string | null;
  /** Model settings and usage captured for this run, when reported by the backend. */
  effort?: string | null;
  contextWindow?: number | null;
  contextTier?: 'default' | 'long_context' | null;
  credits?: number | null;
  /** The prompt as sent, variables filled in. */
  prompt: string;
  /** The model's answer, or the command's output. */
  answer: string;
  decision: HookDecision | null;
  actions: string[];
  costUsd: number;
  /** The hidden session of a run that needed tools: its transcript is the run's. */
  childSessionId?: string | null;
  error?: string | null;
}

export const hookTrigger = (id: string): HookTriggerInfo | undefined => HOOK_TRIGGERS.find((trigger) => trigger.id === id);
export const hookAction = (id: string): HookActionInfo | undefined => HOOK_ACTIONS.find((action) => action.id === id);
export const isHookTrigger = (value: unknown): value is HookTriggerId => typeof value === 'string' && !!hookTrigger(value);
export const isHookAction = (value: unknown): value is HookActionId => typeof value === 'string' && !!hookAction(value);

/** The actions every one of these triggers offers: what a hook with all of them may take. */
export function actionsFor(triggers: readonly HookTriggerId[]): HookActionId[] {
  if (!triggers.length) return [];
  const [first, ...rest] = triggers.map((id) => hookTrigger(id)?.actions ?? []);
  return (first ?? []).filter((action) => rest.every((list) => list.includes(action)));
}

/** The `{{…}}` names a hook with these triggers can use. */
export function variablesFor(triggers: readonly HookTriggerId[]): string[] {
  const names = new Set<string>(HOOK_SESSION_VARIABLES);
  for (const id of triggers) for (const name of hookTrigger(id)?.variables ?? []) names.add(name);
  if (triggers.length) names.add('command.output');
  return [...names];
}

/** The values every one of these triggers fills: what the editor's value palette offers. */
export function commonVariablesFor(triggers: readonly HookTriggerId[]): string[] {
  if (!triggers.length) return [...HOOK_SESSION_VARIABLES];
  const [first, ...rest] = triggers.map((id) => variablesFor([id]));
  return (first ?? []).filter((name) => rest.every((list) => list.includes(name)));
}

/** What each value holds, for the palette's hover and the agent's skill. */
export const HOOK_VARIABLE_INFO: Record<string, string> = {
  'session.id': 'The session id.',
  'session.title': 'The session title.',
  'session.kind': 'work, review, Workspace Master, temporary or subagent.',
  'session.cwd': 'The session folder.',
  'session.branch': 'The checked-out branch.',
  'session.repo': 'host/owner/name of the repo.',
  'session.workspace': 'The workspace name.',
  'session.agent': 'The agent (preset) id.',
  'session.model': 'The session model.',
  'session.backend': 'openrouter, deepseek or copilot.',
  'session.costUsd': 'What the session cost so far, in USD.',
  'session.credits': 'Copilot credits spent so far.',
  'session.minutes': 'Minutes since the session started.',
  trigger: 'The trigger id.',
  'hook.name': 'This hook\'s name.',
  prompt: 'The message the user sent.',
  reply: 'The agent\'s answer.',
  diff: 'Uncommitted changes in the session folder (read only when used).',
  'tool.name': 'The tool name.',
  'tool.args': 'The tool call\'s arguments, as JSON.',
  'tool.command': 'The shell command, for shell tools.',
  'tool.paths': 'The files the call touches.',
  'tool.result': 'What the tool returned.',
  'tool.ok': 'true or false: whether the tool succeeded.',
  'turn.minutes': 'How long the turn ran.',
  plan: 'The goal and todo list.',
  'subagent.name': 'The sub-agent.',
  'subagent.task': 'The task given to the sub-agent.',
  'subagent.result': 'What the sub-agent answered.',
  'artifact.title': 'The artifact title.',
  'artifact.text': 'The artifact text.',
  findings: 'The review findings, as JSON.',
  'review.title': 'The review title.',
  step: 'The OpenSpec step (propose, apply, verify…).',
  change: 'The OpenSpec change name.',
  'context.percent': 'How full the context is, in %.',
  'context.used': 'Context tokens used.',
  'context.size': 'The context window.',
  error: 'The error message.',
  'branch.from': 'The branch before.',
  'branch.to': 'The branch after.',
  now: 'The local date and time.',
  'command.output': 'The output of the hook\'s own command, when it has one.',
};

/** A value token in a prompt or fixed text: `⟦hookvar:tool.args⟧`; files may also say `{{tool.args}}`. */
export const hookVarToken = (name: string): string => `⟦hookvar:${name}⟧`;
const HOOK_VAR_ANY = /⟦hookvar:([\w.]+)⟧|\{\{\s*([\w.]+)\s*\}\}/g;

/** The value names a text uses, in either form. */
export function hookVarsIn(text: string): string[] {
  const names = new Set<string>();
  for (const match of String(text ?? '').matchAll(HOOK_VAR_ANY)) names.add(match[1] ?? match[2]!);
  return [...names];
}

/** `{{name}}` written as `⟦hookvar:name⟧`, so the editor shows chips. */
export const hookVarsToTokens = (text: string): string => String(text ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name: string) => hookVarToken(name));

const TRIGGER_PHRASE: Partial<Record<HookTriggerId, string>> = {
  'session-start': 'When a session starts',
  'session-idle': 'When a session goes idle',
  'session-end': 'When a session ends',
  'user-prompt': 'When you send a message',
  'before-tool-call': 'Before a tool call',
  'approval-requested': 'When a call asks for approval',
  'after-tool-call': 'After a tool call',
  'file-changed': 'When a file changes',
  'before-agent-output': 'Before the agent\'s answer is final',
  'after-agent-output': 'After the agent answers',
  schedule: 'On a schedule',
};

/** One plain-English sentence for a hook: the editor's summary, the list's description, the skill's words. */
export function describeHook(hook: Pick<HookDefinition, 'triggers' | 'actions' | 'prompt' | 'tools' | 'runAs' | 'wait' | 'frequency' | 'everyN' | 'timeoutSec' | 'scope'>): string {
  const triggers = hook.triggers.filter((spec) => isHookTrigger(spec.on));
  if (!triggers.length) return 'Pick when it runs.';
  const when = triggers.map((spec) => {
    const base = TRIGGER_PHRASE[spec.on] ?? hookTrigger(spec.on)!.label;
    const filter = spec.tools?.length ? ` (${spec.tools.join(', ')})` : spec.command ? ` (${spec.command})` : spec.paths?.length ? ` (${spec.paths.join(', ')})` : spec.steps?.length ? ` (${spec.steps.join(', ')})` : '';
    return `${base}${filter}`;
  }).join(' or ');
  const where = hook.scope?.mode === 'include' && hook.scope.repos?.length ? ` in ${hook.scope.repos.join(', ')}` : '';
  const mode = resolveRunAs(hook);
  const effects = hook.actions.filter(isHookAction).map((action) => hookAction(action)!.label.toLowerCase());
  const may = effects.length ? ` and may ${effects.join(', ')}` : '';
  const what = mode === 'inline' ? `it ${effects.length ? effects.join(', ') : 'does nothing yet'}`
    : mode === 'self-check' ? 'it reminds the agent'
    : mode === 'self-check-wait' ? 'the agent must deal with a reminder before it goes on'
    : mode === 'context-check' ? `a small model checks it with the conversation${may}`
    : mode === 'oneshot' ? `a small model checks it${may}`
    : `a hidden session checks it with tools${may}`;
  const waits = triggers.some((spec) => hookWaits(hook, spec.on));
  const wait = waits ? `The session waits up to ${hook.timeoutSec || HOOK_DEFAULTS.timeoutSec} s.` : 'It runs in the background.';
  const often = hook.frequency === 'once-per-turn' ? 'Once per turn.' : hook.frequency === 'once-per-session' ? 'Once per session.'
    : hook.frequency === 'every-n' ? `Every ${nth(hook.everyN ?? 2)} time.` : 'Every time.';
  return `${when}${where}, ${what}. ${wait} ${often}`;
}

const nth = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

export interface HookLint {
  level: 'error' | 'warn';
  /** The editor field it is about. */
  field: 'triggers' | 'actions' | 'prompt' | 'mode' | 'wait' | 'frequency' | 'general';
  text: string;
}

const BUSY_TRIGGERS = new Set<HookTriggerId>(['before-tool-call', 'after-tool-call', 'file-changed', 'approval-requested']);

/** `validateHook`'s errors plus the advice the editor shows next to each field. */
export function lintHook(hook: HookDefinition): HookLint[] {
  const out: HookLint[] = validateHook(hook).map((text) => ({ level: 'error' as const, field: fieldOf(text), text }));
  const triggers = hook.triggers.map((spec) => spec.on).filter(isHookTrigger);
  const filled = new Set(commonVariablesFor(triggers));
  const texts = [hook.prompt, hook.reason, hook.context, hook.notify, hook.message, hook.memory, hook.command].filter(Boolean).join('\n');
  for (const name of hookVarsIn(texts)) {
    if (!filled.has(name)) out.push({ level: 'error', field: 'prompt', text: `"${name}" is not filled by ${triggers.length > 1 ? 'every trigger' : 'this trigger'}.` });
  }
  const mode = resolveRunAs(hook);
  const model = mode === 'oneshot' || mode === 'session' || mode === 'context-check';
  const unfiltered = hook.triggers.filter((spec) => BUSY_TRIGGERS.has(spec.on) && !spec.tools?.length && !spec.command && !spec.paths?.length && !spec.textMatches);
  if (model && unfiltered.some((spec) => hookWaits(hook, spec.on))) {
    out.push({ level: 'warn', field: 'triggers', text: 'A waited-for model check on every tool call adds about 2 s to each one: add a tool, command or path filter.' });
  }
  if ((mode === 'inline' || mode === 'self-check' || mode === 'self-check-wait') && unfiltered.length && (hook.frequency ?? 'always') === 'always') {
    out.push({ level: 'warn', field: 'frequency', text: 'A reminder on every tool call repeats a lot: pick Once per turn, or add a filter.' });
  }
  if (model && hook.prompt.trim() && !/\bnone\b/i.test(hook.prompt)) {
    out.push({ level: 'warn', field: 'prompt', text: 'Say when to answer "none" (do nothing), so the check does not act on every run.' });
  }
  return out;
}

function fieldOf(text: string): HookLint['field'] {
  if (/trigger|schedule|percentage|idle minutes|amount/i.test(text)) return 'triggers';
  if (/action|offered/i.test(text)) return 'actions';
  if (/prompt/i.test(text)) return 'prompt';
  if (/wait/i.test(text)) return 'wait';
  if (/frequency|Nth/i.test(text)) return 'frequency';
  if (/mode|only reminds/i.test(text)) return 'mode';
  return 'general';
}

/** The settings link that opens Configure on the agentic hooks tab (optionally on one hook). */
export const hooksHref = (id?: string): string => `howlness:settings/app/hooks${id ? `/${encodeURIComponent(id)}` : ''}`;

/** A file-safe id from a name: `Secret guard` → `secret-guard`. */
export function hookIdOf(name: string): string {
  return String(name ?? '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'hook';
}

/** What is wrong with a hook, in words the editor can show next to the field. */
export function validateHook(hook: Partial<HookDefinition>): string[] {
  const errors: string[] = [];
  if (!hook.name?.trim()) errors.push('A hook needs a name.');
  const triggers = hook.triggers ?? [];
  if (!triggers.length) errors.push('Pick at least one trigger.');
  for (const spec of triggers) {
    if (!isHookTrigger(spec.on)) errors.push(`Unknown trigger "${String(spec.on)}".`);
    for (const pattern of [spec.textMatches]) if (pattern && !validRegex(pattern)) errors.push(`"${pattern}" is not a valid regular expression.`);
    if (spec.on === 'schedule') {
      const schedule = spec.schedule ?? {};
      if (!schedule.everyMinutes && !schedule.at) errors.push('A schedule needs "every N minutes" or a time.');
      if (schedule.everyMinutes != null && schedule.everyMinutes < 5) errors.push('A schedule runs at most every 5 minutes.');
      if (schedule.at && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(schedule.at)) errors.push('A schedule time is HH:MM.');
    }
    if (spec.on === 'context-threshold' && !(Number(spec.percent) > 0 && Number(spec.percent) < 100)) errors.push('Context fills up needs a percentage between 1 and 99.');
    if (spec.on === 'budget' && !(Number(spec.usd) > 0 || Number(spec.credits) > 0 || Number(spec.minutes) > 0)) errors.push('Budget passed needs an amount or minutes.');
    if (spec.on === 'session-idle' && !(Number(spec.idleMinutes) > 0)) errors.push('Session goes idle needs the idle minutes.');
  }
  if (hook.when?.textMatches && !validRegex(hook.when.textMatches)) errors.push(`"${hook.when.textMatches}" is not a valid regular expression.`);
  const allowed = actionsFor(triggers.map((spec) => spec.on).filter(isHookTrigger));
  const actions = hook.actions ?? [];
  const prompt = hook.prompt?.trim() ?? '';
  const mode = resolveRunAs({ runAs: hook.runAs, prompt, tools: hook.tools ?? 'none' });
  const advisory = mode === 'self-check' || mode === 'self-check-wait';
  if (hook.runAs && !(['auto', ...HOOK_RUN_MODES.map((item) => item.id)] as string[]).includes(hook.runAs)) errors.push(`Unknown run mode "${String(hook.runAs)}".`);
  if (!actions.length && !advisory) errors.push('Pick at least one action.');
  for (const action of actions) {
    if (!isHookAction(action)) errors.push(`Unknown action "${String(action)}".`);
    else if (triggers.length && !allowed.includes(action)) errors.push(`"${hookAction(action)!.label}" is not offered on every trigger of this hook.`);
  }
  const blocking = actions.filter((action) => isHookAction(action) && triggers.some((spec) => isHookTrigger(spec.on) && hookTrigger(spec.on)!.blocking && isBlockingAction(action, spec.on)));
  if (advisory && blocking.length) {
    errors.push(`${hookRunMode(mode)!.label} only reminds the agent: it cannot ${blocking.map((action) => hookAction(action)!.label.toLowerCase()).join(', ')}. Pick a check mode or drop those actions.`);
  }
  if (hook.wait === 'no' && blocking.length && !advisory) errors.push('A hook that may refuse, allow or rewrite must wait: set Wait to auto or yes.');
  if (hook.wait && !['auto', 'yes', 'no'].includes(hook.wait)) errors.push(`Unknown wait "${String(hook.wait)}".`);
  if (hook.frequency && !HOOK_FREQUENCIES.some((item) => item.id === hook.frequency)) errors.push(`Unknown frequency "${String(hook.frequency)}".`);
  if (hook.frequency === 'every-n' && !(Number(hook.everyN) >= 2)) errors.push('Every Nth time needs N of 2 or more.');
  if (!prompt) {
    if (hookRunMode(mode)?.needsPrompt) errors.push(`${hookRunMode(mode)!.label} needs a prompt.`);
    const needs = actions.filter((action) => hookAction(action)?.needsModel);
    if (needs.length) errors.push(`${needs.map((action) => hookAction(action)!.label).join(', ')} need${needs.length === 1 ? 's' : ''} a prompt.`);
  } else if (mode === 'inline') {
    const needs = actions.filter((action) => hookAction(action)?.needsModel);
    if (needs.length) errors.push(`${needs.map((action) => hookAction(action)!.label).join(', ')} need${needs.length === 1 ? 's' : ''} a model: pick a check mode.`);
  }
  if (actions.includes('run-command') && !hook.command?.trim()) errors.push('Run a command needs the command.');
  if (actions.includes('switch-model') && !prompt && !hook.switchTo?.trim()) errors.push('Switch model needs the model to switch to.');
  if (hook.scope && hook.scope.mode !== 'all' && !(hook.scope.repos?.length || hook.scope.folders?.length)) {
    errors.push(hook.scope.mode === 'include' ? 'Pick the repos or folders it runs in.' : 'Pick the repos or folders it skips.');
  }
  if (hook.timeoutSec != null && !(hook.timeoutSec >= 5 && hook.timeoutSec <= 900)) errors.push('The timeout is 5 to 900 seconds.');
  return errors;
}

function validRegex(pattern: string): boolean {
  try {
    new RegExp(stripInlineFlags(pattern).source, stripInlineFlags(pattern).flags);
    return true;
  } catch {
    return false;
  }
}

/** `(?i)` at the start of a pattern is the common way to say "ignore case"; JavaScript wants it as a flag. */
export function stripInlineFlags(pattern: string): { source: string; flags: string } {
  const match = /^\(\?([a-z]+)\)/.exec(pattern);
  if (!match) return { source: pattern, flags: '' };
  const flags = [...new Set(match[1]!.split('').filter((flag) => 'ims'.includes(flag)))].join('');
  return { source: pattern.slice(match[0].length), flags };
}

/** A regular expression from a hook pattern, or null when it does not compile. */
export function hookRegex(pattern: string): RegExp | null {
  try {
    const { source, flags } = stripInlineFlags(pattern);
    return new RegExp(source, flags);
  } catch {
    return null;
  }
}

/** Matches `*` (anything) and `?` (one character) against a whole value, ignoring case. */
export function wildcardMatch(pattern: string, value: string): boolean {
  const source = pattern.trim().split('*').map((part) => part.split('?').map(escapeRegex).join('.')).join('.*');
  return new RegExp(`^${source}$`, 'i').test(value.trim());
}

/** A path glob (`**`, `*`, `?`) against a forward-slash path; a pattern without a slash matches the file name anywhere. */
export function globMatch(pattern: string, file: string): boolean {
  const normal = file.replace(/\\/g, '/');
  const glob = pattern.trim().replace(/\\/g, '/');
  if (!glob) return false;
  let source = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index]!;
    if (char === '*' && glob[index + 1] === '*') {
      source += glob[index + 2] === '/' ? '(?:.*/)?' : '.*';
      index += glob[index + 2] === '/' ? 2 : 1;
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += escapeRegex(char);
  }
  const re = new RegExp(`(^|/)${source}$`, 'i');
  return glob.includes('/') ? re.test(normal) : re.test(normal.split('/').pop() ?? normal);
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `host/owner/name` of a git remote URL (https, ssh or scp form), lower-cased, or null. */
export function repoKeyOf(remote: string): string | null {
  const text = String(remote ?? '').trim();
  if (!text) return null;
  const scp = /^[\w.-]+@([^:/]+):(.+?)(?:\.git)?\/?$/.exec(text);
  if (scp) return `${scp[1]}/${scp[2]}`.toLowerCase();
  try {
    const url = new URL(text);
    const name = url.pathname.replace(/^\/+/, '').replace(/\.git\/?$/, '').replace(/\/+$/, '');
    if (!url.hostname || !name.includes('/')) return null;
    return `${url.hostname}/${name}`.toLowerCase();
  } catch {
    const plain = text.replace(/\.git$/, '').replace(/^\/+|\/+$/g, '');
    return /^[^/\s]+\/[^/\s]+\/[^/\s]+$/.test(plain) ? plain.toLowerCase() : null;
  }
}
