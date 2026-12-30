import path from 'node:path';
import type { ApprovalMode, ApprovalPolicy, Preset } from '@howlness/protocol';

/**
 * Tool-approval policy. Kept backend-neutral: the PI adapter calls it from a
 * `tool_call` hook, the Copilot adapter calls it for ACP permission requests,
 * so "safe/ask/all", deny patterns and the My Notes guard mean the same thing
 * whichever agent loop is running the session.
 */

export interface PermissionRequest {
  toolName: string;
  input: Record<string, unknown>;
  title: string;
  runId: string;
  callId: string;
  /** Set when the call asks because untrusted content is in the session, not because of the mode: the card says so. */
  reason?: string;
}

export type PermissionDecision = 'allow' | 'deny' | 'ask';

/** The four answers the approval card offers. */
export type ApprovalAnswer = 'allow_once' | 'allow_session' | 'allow_always' | 'deny';

/** A card's answer, or a refusal nobody clicked (a hook, a run with nobody to ask) with its reason, so the agent is not told the user said no. */
export type ApprovalOutcome = ApprovalAnswer | { refused: string };

/** The modes a session can be pinned to, in order of how much they ask. */
export const APPROVAL_MODES: ReadonlySet<ApprovalMode> = new Set<ApprovalMode>(['ask', 'safe', 'auto', 'all']);

/**
 * The policy a session runs under: the global settings, with the session's own
 * mode when it has one. Deny patterns and always-allowed tools stay global.
 */
export function policyFor(policy: ApprovalPolicy, approvals: ApprovalMode | null | undefined): ApprovalPolicy {
  return approvals ? { ...policy, mode: approvals } : policy;
}

/** How much each mode lets run without asking: ask < safe < auto < all. */
const MODE_RANK: Record<ApprovalMode, number> = { ask: 0, safe: 1, auto: 2, all: 3 };

/**
 * Whether moving a session from `current` to `next` lets more tools run without asking. Only the user
 * may do that: an agent (configure_session) can make a session stricter, never looser, or a prompt
 * injection could switch a session to "allow all" and then message it.
 */
export function loosensApprovals(current: ApprovalMode, next: ApprovalMode): boolean {
  return MODE_RANK[next] > MODE_RANK[current];
}

export const READ_ONLY: ReadonlySet<string> = new Set(['read', 'grep', 'find', 'ls']);
export const SHELL: ReadonlySet<string> = new Set(['bash', 'powershell']);

/**
 * The tool whose rules a call follows: a background command is a shell command, so every gate (the approval mode, deny
 * patterns, CLI tool settings, untrusted content, hooks) sees `bash` and none of them can be passed by picking it.
 */
export const gatedToolName = (toolName: string): string => (toolName === 'start_command' ? 'bash' : toolName);
const PATH_TOOLS = new Set(['read', 'edit', 'write', 'grep', 'find', 'ls']);
/** Tools whose `path` argument names a file they are about to change. */
export const WRITE_PATH_TOOLS: ReadonlySet<string> = new Set(['edit', 'write', 'apply_patch', 'multiedit', 'patch']);
const READ_TOOLS: ReadonlySet<string> = new Set(['read', 'grep', 'find', 'ls']);
/** Tools the file rules (protected paths, "Always denied" paths) apply to; `delete` and `move` are the Copilot CLI's. */
const FILE_TOOLS: ReadonlySet<string> = new Set([...PATH_TOOLS, ...WRITE_PATH_TOOLS, 'delete', 'move']);

/** Every file a call names: its `path`, or the files its patch (`apply_patch`) adds, changes, moves or deletes. */
export function callPaths(input: Record<string, unknown>): string[] {
  const named = [input.path, input.file_path].filter((value): value is string => typeof value === 'string' && value.length > 0);
  if (named.length) return named;
  const patch = [input.patch, input.input].find((value): value is string => typeof value === 'string' && value.includes('*** Begin Patch'));
  return patch ? [...patch.matchAll(/^\*\*\* (?:(?:Update|Add|Delete) File|Move to):[ \t]*(.+?)[ \t]*\r?$/gm)].map((match) => match[1]!) : [];
}

const filesOf = (toolName: string, input: Record<string, unknown>): string[] => (FILE_TOOLS.has(toolName) ? callPaths(input) : []);

/**
 * The protected file a call names, if any. A change to a relative `.env` counts like one to its full path (hence the
 * leading slash); reading one by its relative path stays a question for the mode and the untrusted-content rules.
 */
const protectedFile = (toolName: string, files: string[]): string | undefined =>
  files.find((file) => isSensitivePath(READ_TOOLS.has(toolName) ? file : `/${file}`));

/** Our own tools: they never touch the machine on their own, so they are always allowed. */
const INTERNAL_TOOLS = new Set([
  'ask_user',
  'ask_user_secret',
  // They read names and states, or show the user a card: nothing changes until the user clicks.
  'list_capabilities',
  'request_capability',
  'suggest_next_steps',
  // A sub-agent saying how its task went: it only fills in the card its spawner shows.
  'report_outcome',
  'link_sessions',
  'task',
  'start_session',
  'message_session',
  // A lead handing work to another lead: the Workspace Master to a Change Master, and a Change Master to the Workspace Master.
  'message_change_master',
  'message_workspace_master',
  'rename_session',
  'archive_sessions',
  // Stopping another session's turn ends howlness's own work on it, not the machine: its files stay.
  'stop_session',
  'list_sessions',
  // Other sessions: reading them, waiting for them and changing their model/effort/mode only touch howlness's own state.
  'read_session',
  // Only a cost review session has it: cost figures, no content.
  'read_costs',
  'read_session_artifacts',
  'wait_for_session',
  // Only the background commands of the session itself; starting one is gated as bash.
  'read_command',
  'stop_command',
  'watch_session',
  'unwatch_session',
  'retry_session',
  'resume_session',
  'configure_session',
  // Answering a launched session's question: only howlness's own record of the session changes.
  'answer_question',
  // The visible plan: it only writes the session's own goal and todo list.
  'set_goal',
  'todo_write',
  'todo_tick',
  // The repo's Artifacts tab: copies text or a file into the app's data folder, never the repo, and reads it back.
  'publish_artifact',
  'read_artifacts',
  // Reads the user's own notes; nothing may write them.
  'read_my_notes',
  // Names the session with an emoji: a label, not a change to the machine.
  'set_session_emoji',
  // Keeps a skill's instructions across compactions: a record in howlness's own session store.
  'pin_skill',
  // OpenSpec (features/openspec): a read-only digest, and starting a stage session (gated by the engine, like start_session).
  'openspec_status',
  'openspec_run_stage',
  // The code repos of a change (features/openspec): howlness's own record of it; the user's picks stay theirs.
  'openspec_repos',
  // Tracking another pull request of a change (features/openspec): it only writes howlness's own record of the change and reads GitHub.
  'openspec_related_pr_add',
  'openspec_related_pr_remove',
  // OpenSpec log entries (features/openspec): they only write howlness's own record of the change.
  'record_decision',
  'record_correction',
  // Agent memory (src/memory.ts): notes in howlness's own data folder, never the repo.
  'memory_save',
  'memory_update',
  'memory_delete',
  'memory_list',
  // What the agents know about the user (src/user-memory.ts): howlness's own data folder, never the repo. A session
  // that read untrusted content must ask first for the writes (see taint.ts).
  'user_memory_save',
  'user_memory_update',
  'user_memory_list',
  'glossary_set',
  'glossary_list',
  // Web access (src/web.ts): GET-only, public hosts only (every redirect hop checked), results marked as untrusted text.
  'web_search',
  'web_fetch',
]);

/**
 * UI-testing tools: they drive a sandboxed browser tab, not the machine, so they
 * never need an approval card (agents would otherwise stall on every click).
 */
export const UI_TOOLS = new Set([
  'ui_open',
  'ui_snapshot',
  'ui_act',
  'ui_assert',
  'ui_screenshot',
  'ui_logs',
  'ui_eval',
  'ui_close',
]);

/** Glob-ish match: `*` is any run of characters, matching is case-insensitive. */
export function matchesPattern(text: string, pattern: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  // A pattern that starts with a word starts at a word: "format " (the drive command) must not match `--format x`.
  // A leading `*` still matches anywhere.
  const start = /^\w/.test(pattern) ? '(?<![\\w-])' : '';
  try {
    return new RegExp(`^.*${start}${escaped}.*$`, 'i').test(text);
  } catch {
    return text.toLowerCase().includes(pattern.toLowerCase());
  }
}

/** A quoted string after one of these is a command that runs, so its text is checked like the rest of the command. */
const RUNS_QUOTED = /(?:^|[\s;&|(])(?:-c|-command|\/c|\/k|iex|invoke-expression|eval|exec)\s*$/i;

/**
 * The part of a shell command that is code: quoted strings that are only data (a commit message, an `echo`, a `grep`
 * pattern) are blanked, so a word in them ("the title format …") never reads as the command it names. A quoted string
 * that is run (`bash -c "…"`, `iex '…'`) is kept, and so is a `$(…)` or backtick inside double quotes.
 */
export function shellCode(command: string): string {
  let out = '';
  let index = 0;
  while (index < command.length) {
    const char = command[index]!;
    if (char !== '"' && char !== "'") {
      out += char;
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < command.length && command[end] !== char) end += char === '"' && (command[end] === '\\' || command[end] === '`') ? 2 : 1;
    const body = command.slice(index + 1, Math.min(end, command.length));
    const runs = RUNS_QUOTED.test(out);
    let kept = body;
    if (!runs) {
      // Only what a shell would run inside double quotes stays: `$( … )` and backtick substitutions.
      kept = char === '"' ? body.replace(/\$\([^)]*\)|`[^`]*`/g, (code) => `\u0000${code}\u0000`).split('\u0000').map((part, i) => (i % 2 ? part : ' '.repeat(part.length))).join('') : ' '.repeat(body.length);
    }
    out += char + kept + (end < command.length ? char : '');
    index = end + 1;
  }
  return out;
}

/** Where a command starts: the beginning, or just after one of these (a quote counts: `bash -c "format D:"` runs it). */
const COMMAND_BOUNDARY = /[;&|(\n'"`{]/;
/** A pattern that is one word names a program (`format`, `dd`, `mkfs`), not a phrase to find anywhere. */
const PROGRAM_NAME = /^[a-z][\w-]*$/i;

/**
 * Whether a shell command matches a deny pattern, judged on its code (see `shellCode`), not on the data it quotes.
 *
 * A one-word pattern names a program, so it only matches where a command starts: `format` refused the drive utility,
 * but it also killed `… | Format-Table -AutoSize` and `git log --format=…`, which run nothing of the sort. Phrases
 * (`rm -rf /`) and patterns with a wildcard keep matching anywhere in the code.
 */
export function commandMatchesPattern(command: string, pattern: string): boolean {
  const code = shellCode(command);
  // The shipped list writes `format ` with the space that used to stand for "followed by"; the word is the program.
  const program = pattern.trim();
  if (!PROGRAM_NAME.test(program)) return matchesPattern(code, pattern);
  const text = code.toLowerCase();
  const wanted = program.toLowerCase();
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) {
    const after = text[at + wanted.length];
    if (after !== undefined && /[\w-]/.test(after)) continue;
    let before = at - 1;
    while (before >= 0 && /\s/.test(code[before]!)) before -= 1;
    if (before < 0 || COMMAND_BOUNDARY.test(code[before]!)) return true;
  }
  return false;
}

export function describeTool(toolName: string, input: Record<string, unknown>): string {
  if (SHELL.has(toolName) && typeof input.command === 'string') return input.command.slice(0, 300);
  if (typeof input.path === 'string') return `${toolName} ${input.path}`;
  if (typeof input.query === 'string') return `${toolName} ${input.query}`;
  if (typeof input.task === 'string') return `${toolName} ${input.task.slice(0, 200)}`;
  try {
    return `${toolName} ${JSON.stringify(input).slice(0, 200)}`;
  } catch {
    return toolName;
  }
}

/**
 * Entries of the shipped "Always denied" list the `auto` mode can judge: a git command that throws work away is right when
 * the user asked for exactly that. The rest of the list, and anything the user added, is refused in every mode.
 */
const JUDGED_IN_AUTO: ReadonlySet<string> = new Set(['git push --force', 'git push -f', 'git reset --hard', 'git clean -fdx']);

/**
 * Whether `classify` (with `canJudge`) asks about this call where another mode would refuse it: a protected path, or a
 * shipped deny entry above. Nothing but the classifier or the user may let it run, so a "session" or "always" allowance
 * and a hook's pre-approval do not count.
 */
export function heldForJudgement(toolName: string, input: Record<string, unknown>, policy: ApprovalPolicy): boolean {
  if (policy.mode !== 'auto') return false;
  const command = typeof input.command === 'string' ? input.command : '';
  const files = filesOf(toolName, input);
  const denied = policy.denyPatterns.filter((entry) => (command && commandMatchesPattern(command, entry)) || files.some((file) => matchesPattern(file, entry)));
  if (denied.some((entry) => !JUDGED_IN_AUTO.has(entry.trim().toLowerCase()))) return false;
  return denied.length > 0 || !!protectedFile(toolName, files);
}

/**
 * Policy decision before any UI is involved. `ask` means the caller surfaces an
 * approval card and waits for the user. `canJudge`: this session has a classifier or a person to answer an `ask`; without
 * one an unattended run would let it through, so what `auto` would have judged stays refused.
 */
export function classify(
  toolName: string,
  input: Record<string, unknown>,
  policy: ApprovalPolicy,
  sessionAllowed: Set<string>,
  canJudge = false,
): PermissionDecision {
  if (canJudge && heldForJudgement(toolName, input, policy)) return 'ask';
  // Deny patterns and secret paths come first: a tool the user allowed for the session or for good
  // ("allow bash") must not also allow the commands and files the user said are never allowed.
  const command = typeof input.command === 'string' ? input.command : '';
  const files = filesOf(toolName, input);
  for (const pattern of policy.denyPatterns) {
    if (command && commandMatchesPattern(command, pattern)) return 'deny';
    if (files.some((file) => matchesPattern(file, pattern))) return 'deny';
  }

  // Paths that must never be touched by an agent, whatever the mode.
  if (protectedFile(toolName, files)) {
    return policy.mode === 'ask' ? 'ask' : 'deny';
  }

  // In auto a broad "always allow bash" would let every command past the classifier, so it is ignored there; the
  // classifier decides each command instead. Allowing a tool for this session still lets it run.
  if (sessionAllowed.has(toolName)) return 'allow';
  if (policy.alwaysAllow.includes(toolName) && !(policy.mode === 'auto' && SHELL.has(toolName))) return 'allow';

  if (toolName.startsWith('howlness_')) return 'allow';
  if (INTERNAL_TOOLS.has(toolName)) return 'allow';
  if (UI_TOOLS.has(toolName)) return 'allow';
  if (toolName.startsWith('mcp__')) {
    if (policy.mode === 'all') return 'allow';
    return 'ask';
  }
  if (policy.mode === 'all') return 'allow';
  // `auto` decides like `safe` here; the gate then sends its `ask` to the classifier instead of a card.
  if (policy.mode === 'safe' || policy.mode === 'auto') {
    if (READ_ONLY.has(toolName)) return 'allow';
    return 'ask';
  }
  return 'ask';
}

/**
 * Whether a call only edits the task list of the session's own OpenSpec change. Ticking a task is howlness's own
 * bookkeeping: in `safe` it asked the user once per task, 19 times for one change.
 */
export function editsOwnTaskList(toolName: string, input: Record<string, unknown>, change: string | null | undefined, inside: (file: string) => boolean): boolean {
  if (!change || !WRITE_PATH_TOOLS.has(toolName)) return false;
  const files = callPaths(input);
  const tail = `openspec/changes/${change}/tasks.md`.toLowerCase();
  return files.length > 0 && files.every((file) => {
    const plain = file.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
    return !plain.includes('..') && (plain === tail || plain.endsWith(`/${tail}`)) && inside(file);
  });
}

/**
 * What the agent is told about approvals before it starts, so it plans around a check instead of running into it. Sent
 * with a prompt only when it changed: about 200 tokens once, against a refused turn and its retry each time.
 */
export function approvalGuidance(policy: ApprovalPolicy, folders: string[]): string {
  const denied = policy.denyPatterns.map((entry) => entry.trim()).filter(Boolean);
  const inAuto = policy.mode === 'auto';
  const always = denied.filter((entry) => !inAuto || !JUDGED_IN_AUTO.has(entry.toLowerCase()));
  const never = always.length ? `Always refused: ${always.slice(0, 30).join('; ')}.` : '';
  const where = folders.length ? ` (${folders.join(', ')})` : '';
  const lines: Record<ApprovalPolicy['mode'], string[]> = {
    auto: [
      `Runs at once: reading, searching, commands that only read, edits inside this session's folders${where}, and the project's own tests, type checks, linters, builds and dev servers there, run as plain commands.`,
      'Checked by a model and normally allowed: other project scripts, declared dependencies, local commits, pushing your own branch, a pull request the user asked for, reading application logs and looking at local processes.',
      'Refused unless the user asked for that very action: git reset --hard, git clean, force pushes, deleting work that was there before, reading .env values, credential files or private keys, '
        + 'changing things outside the project, pushing to a shared branch, publishing or deploying, skipping hooks or checks, running code downloaded from the internet.',
      'If the task needs one of those, ask the user for exactly that step before you build on it, or do the rest first and leave it to the end. A clear yes from the user clears it.',
    ],
    safe: [
      'Reading and searching run at once. Every edit and command shows the user a card, so make each one count: put the changes to a file in one edit, and join commands that belong together. Ticking tasks in your own change\'s tasks.md never asks.',
    ],
    ask: ['Every tool call shows the user a card, so make each one count: put the changes to a file in one edit, and join commands that belong together.'],
    all: ['Everything runs without asking.'],
  };
  return [
    `Approvals (mode: ${policy.mode}). This says what needs a yes, not how much to do: do the full job, and never pick a weaker way or ask permission for ordinary work because of it.`,
    ...lines[policy.mode],
    never,
  ].filter(Boolean).join('\n');
}

/** Why `classify` said `deny`, in words the user can act on. */
export function denialReason(toolName: string, input: Record<string, unknown>, policy: ApprovalPolicy): string {
  const command = typeof input.command === 'string' ? input.command : '';
  const files = filesOf(toolName, input);
  const pattern = policy.denyPatterns.find((entry) => (command && commandMatchesPattern(command, entry)) || files.some((file) => matchesPattern(file, entry)));
  if (pattern) return `it matches "${pattern}" in the "Always denied" list of the approval settings`;
  const secret = protectedFile(toolName, files);
  if (secret) return `${secret} is a protected path (keys, credentials or secrets)`;
  return 'the approval policy does not allow it';
}

/** The line the Copilot CLI ends a turn with after a refused tool call: it reads every refusal as the user's. */
const CLI_CANCEL_LINE = /operation cancelled by user\.?\s*$/i;

/**
 * A Copilot turn howlness ended by refusing a tool call: the CLI stops the whole turn after any refusal and says
 * "Operation cancelled by user". Returns what the turn should report instead, or null when the turn ended otherwise
 * (nothing was refused, the user pressed Stop, or the agent carried on and wrote its own answer).
 */
export function refusedTurnMessage(denials: string[], lastText: string, cancelled: boolean): string | null {
  if (!denials.length) return null;
  if (!cancelled && !CLI_CANCEL_LINE.test(lastText)) return null;
  const what = denials.length === 1 ? 'a tool call' : `${denials.length} tool calls`;
  return `howlness refused ${what}, so the Copilot CLI stopped the turn. Nobody cancelled it: the CLI words any refusal as "Operation cancelled by user".\n`
    + denials.map((entry) => `- ${entry}`).join('\n')
    + '\nFix what is named above, then press Retry.';
}

/** Whether a failed turn's message is the one `refusedTurnMessage` builds: the turn only ended because a tool call was refused. */
export const isRefusedTurnError = (message: string): boolean => message.startsWith('howlness refused ');

/** Fix for a refusal by `classify`: only the user's own deny list and protected paths refuse regardless of the mode. */
export function policyFix(reason: string): string {
  return reason.includes('"Always denied"')
    ? 'Fix: "Allow all" does not override it. Remove that entry from the "Always denied" list in the approval settings, or have the agent do it another way.'
    : 'Fix: "Allow all" does not override it. Have the agent leave that path alone.';
}

export function isSensitivePath(value: string): boolean {
  const text = value.replace(/\\/g, '/').toLowerCase();
  // A template holds no secret, and source code about credentials (`src/credentials.ts`) is only named after them.
  if (/\/\.env[\w.-]*\.(?:example|sample|template|dist)$/.test(text)) return false;
  if (/\/credentials(?:\.(?:json|ya?ml|toml|ini|xml|csv|db|enc|txt|bak))?(?:$|\/)/.test(text) && !/\/credentials\/.*\.(?:[cm]?[jt]sx?|svelte|vue|py|go|rs|java|kt|cs|rb|php|md|css|html)$/.test(text)) return true;
  return [
    '/.ssh/',
    '/.gnupg/',
    '/.aws/',
    '/id_rsa',
    '/id_ed25519',
    '/.env',
    '/secrets.json',
    '/.git/config',
  ].some((needle) => text.includes(needle)) || text.startsWith('~/.ssh');
}

const NOTES_DENIAL = 'My Notes belongs to the user: no agent tool can write it. It is read-only to you, whatever the '
  + 'approval policy says. Read it with read_my_notes; if the user wants a change there, offer the wording and let them '
  + 'type it themselves.';

/**
 * My Notes is written only by the user. This is the one policy that even an
 * approval could not override, so it is checked before `classify`.
 *
 * It is a guardrail inside the engine process (like every other tool gate), not
 * a sandbox: it covers the file tools and shell commands that name the notes
 * folder, which is where a session would realistically write.
 */
export function notesWriteDenial(
  toolName: string,
  input: Record<string, unknown>,
  notesDir: string | null | undefined,
): string | null {
  if (!notesDir) return null;
  const needle = notesDir.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '');
  if (!needle) return null;
  const mentions = (value: unknown) => typeof value === 'string'
    && value.replace(/\\/g, '/').toLowerCase().includes(needle);
  if (SHELL.has(toolName) && mentions(input.command)) return NOTES_DENIAL;
  if (WRITE_PATH_TOOLS.has(toolName) && callPaths(input).some(mentions)) return NOTES_DENIAL;
  return null;
}

/** What a side chat (ADR-0058) never does: change files, run commands, or start, message or reconfigure other sessions. */
const SIDE_CHAT_TOOL_LIST = [
  'edit', 'write', 'bash', 'start_command', 'read_command', 'stop_command', 'task', 'run_approach', 'run_checks', 'check_run_status',
  'start_session', 'message_session', 'message_change_master', 'message_workspace_master', 'archive_sessions', 'configure_session',
  'answer_question', 'retry_session', 'resume_session', 'openspec_run_stage', 'openspec_new_change',
  'openspec_repos', 'openspec_related_pr_add', 'openspec_related_pr_remove', 'record_decision', 'record_correction', 'publish_artifact',
];
export const SIDE_CHAT_BLOCKED: ReadonlySet<string> = new Set(SIDE_CHAT_TOOL_LIST);

const SIDE_CHAT_PROMPT = 'This is a side chat: a throwaway aside the user opened next to their main session to ask something quickly. '
  + 'It is read-only: you can read files and search, but you cannot change files, run commands or contact other sessions, so do not offer to. '
  + 'Answer briefly and directly; the main session never sees this chat.';

/** The preset a side chat runs with: the session's own, minus every tool that changes anything. */
export function sideChatPreset<T extends Preset>(preset: T): T {
  return {
    ...preset,
    ...(preset.tools?.length ? { tools: preset.tools.filter((name) => !SIDE_CHAT_BLOCKED.has(name)) } : {}),
    excludeTools: [...new Set([...(preset.excludeTools ?? []), ...SIDE_CHAT_TOOL_LIST])],
    systemPromptAppend: [preset.systemPromptAppend, SIDE_CHAT_PROMPT].filter(Boolean).join('\n\n'),
  };
}

/**
 * Why a Copilot session may not run a tool its preset leaves out: a preset with a tool list or excluded tools
 * promises not to change files or run commands, and the CLI has every tool anyway.
 */
export function presetToolDenial(preset: { name: string; tools?: string[]; excludeTools?: string[] }, toolName: string): string | null {
  const changes = toolName === 'edit' || toolName === 'delete' || toolName === 'move';
  const shell = toolName === 'bash';
  if (!changes && !shell) return null;
  const listed = preset.tools?.length ? preset.tools : null;
  const excluded = preset.excludeTools ?? [];
  const has = (name: string) => (!listed || listed.includes(name)) && !excluded.includes(name);
  if (changes && !has('edit') && !has('write')) return `The ${preset.name} agent does not change files, so this tool was refused.`;
  if (shell && !has('bash')) return `The ${preset.name} agent does not run commands, so this tool was refused.`;
  return null;
}

/**
 * What a Workspace Master or Change Master never calls (ADR-0084): it coordinates, so it changes no file, starts no
 * background command and drives no browser. Its shell stays, for fast reads (`masterShellDenial` refuses the runs).
 */
export const MASTER_EXCLUDED_TOOLS: string[] = [
  'edit', 'write', 'apply_patch', 'multiedit', 'patch', 'delete', 'move',
  'start_command', 'read_command', 'stop_command',
  // Checks run in a session of their own (OpenSpec's Checks stage), which the master starts.
  'run_checks', 'check_run_status',
  ...UI_TOOLS,
];

const MASTER_SHELL_DENIAL = 'A Workspace Master or Change Master does not run tests, E2E or browser checks, linters, type checks, builds, installs or dev servers, '
  + 'even when the run is read-only and whatever the user or a next-step button asked: that work belongs to a stage or worker session. '
  + 'Hand it over with openspec_run_stage, message_session or start_session, write the whole request in its brief, end your turn and read what comes back.';

/** Programs that only run tests, checks, builds or browsers. */
const RUNNER_PROGRAMS = new Set([
  'playwright', 'vitest', 'jest', 'mocha', 'cypress', 'pytest', 'py.test', 'tox', 'nox', 'mvn', 'mvnw', 'gradle', 'gradlew',
  'tsc', 'svelte-check', 'eslint', 'mypy', 'ruff', 'sonar-scanner', 'make', 'just',
]);
const RUNNER_SCRIPT = /(?:^|[:._-])(?:test|tests|verify|check|checks|e2e|lint|build|dev|typecheck|start|serve|watch|preview|app|ci|vitest|playwright|jest|cypress)(?:$|[:._-])/i;
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const PACKAGE_RUN_COMMANDS = new Set(['test', 't', 'tst', 'ci', 'install', 'i', 'add', 'start']);
const RUN_WRAPPERS = new Set(['rtk', 'proxy', 'time', 'sudo', 'env', 'call', 'nohup', 'command', 'exec']);
const SHELL_PROGRAMS = new Set(['bash', 'sh', 'zsh', 'pwsh', 'powershell', 'cmd']);
const TOOL_SUBCOMMANDS: Record<string, ReadonlySet<string>> = {
  cargo: new Set(['test', 'build', 'check', 'clippy', 'run', 'bench', 'nextest']),
  go: new Set(['test', 'build', 'vet', 'run', 'install']),
  dotnet: new Set(['test', 'build', 'run', 'publish', 'restore', 'watch']),
};
const NODE_MODULES_RUNNER = /node_modules[\\/](?:\.bin[\\/])?(?:@playwright[\\/]test|playwright|vitest|jest|mocha|cypress|typescript|tsc|eslint|svelte-check)(?:[\\/]|$)/i;

const programName = (token: string): string => token.replace(/^[\\/]+/, '').split(/[\\/]/).pop()!.toLowerCase().replace(/\.(?:exe|cmd|bat|ps1|sh)$/, '');
const isFlag = (token: string): boolean => token.startsWith('-') || (token.startsWith('/') && token.length <= 3);

function runnerIn(tokens: string[]): boolean {
  let at = 0;
  while (at < tokens.length) {
    const token = tokens[at]!;
    const name = programName(token);
    if (/^[\w.]+=/.test(token) || /^\$env:/i.test(token) || RUN_WRAPPERS.has(name)) at += 1;
    else if (SHELL_PROGRAMS.has(name)) {
      at += 1;
      while (at < tokens.length && isFlag(tokens[at]!)) at += 1;
    } else break;
  }
  const [first, ...rest] = tokens.slice(at);
  if (!first) return false;
  const program = programName(first);
  if (RUNNER_PROGRAMS.has(program)) return true;
  const args = rest.filter((arg) => !isFlag(arg));
  if (program === 'npx' || program === 'bunx' || program === 'pnpx') return RUNNER_PROGRAMS.has(programName(args[0] ?? ''));
  if (PACKAGE_MANAGERS.has(program)) {
    const [sub = '', script = ''] = args;
    if (sub === 'dlx' || sub === 'exec' || sub === 'x') return RUNNER_PROGRAMS.has(programName(script));
    if (PACKAGE_RUN_COMMANDS.has(sub) || (program === 'yarn' && !sub)) return true;
    if (sub === 'run' || sub === 'run-script') return RUNNER_SCRIPT.test(script);
    return program !== 'npm' && RUNNER_SCRIPT.test(sub);
  }
  if (program === 'node' || program === 'nodejs') return NODE_MODULES_RUNNER.test(args[0] ?? '');
  if (/^(?:python|python3|py)$/.test(program)) {
    const at = rest.indexOf('-m');
    return at >= 0 && /^(?:pytest|unittest|playwright|mypy|ruff|tox)$/.test(rest[at + 1] ?? '');
  }
  if (program === 'uv' || program === 'poetry' || program === 'pipx') return RUNNER_PROGRAMS.has(programName(args[1] ?? '')) || RUNNER_PROGRAMS.has(programName(args[0] ?? ''));
  return TOOL_SUBCOMMANDS[program]?.has(args[0] ?? '') ?? false;
}

/**
 * Why a Workspace Master or Change Master may not run a shell command: it starts a test, check, build, install or dev-server
 * run, which a session does for it (ADR-0084). Checked before `classify`, so even `Allow all` respects it. Only the program
 * a command starts with is judged, on its code (`shellCode`): `rg playwright`, `git log --grep vitest` and `cat vitest.config.ts` are reads.
 */
export function masterShellDenial(toolName: string, input: Record<string, unknown>): string | null {
  if (!SHELL.has(toolName) || typeof input.command !== 'string') return null;
  const code = shellCode(input.command).replace(/['"]/g, ' ');
  for (const part of code.split(/[;&|()\n`{}]/)) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length && runnerIn(tokens)) return MASTER_SHELL_DENIAL;
  }
  return null;
}

/** What an agent cannot do, from its tool list: what a lead must know before it hands the agent work. */
export function presetLimits(preset: { name: string; tools?: string[]; excludeTools?: string[] }): string[] {
  const out: string[] = [];
  if (presetToolDenial(preset, 'edit')) out.push('cannot change files');
  if (presetToolDenial(preset, 'bash')) out.push('cannot run commands');
  return out;
}
