import path from 'node:path';
import type { ApprovalMode, ApprovalPolicy } from '@howlness/protocol';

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

/** The modes a session can be pinned to, in order of how much they ask. */
export const APPROVAL_MODES: ReadonlySet<ApprovalMode> = new Set<ApprovalMode>(['ask', 'safe', 'all']);

/**
 * The policy a session runs under: the global settings, with the session's own
 * mode when it has one. Deny patterns and always-allowed tools stay global, and
 * so does the read-only scope a review session gets — that is a hard boundary,
 * not a mode.
 */
export function policyFor(policy: ApprovalPolicy, approvals: ApprovalMode | null | undefined): ApprovalPolicy {
  return approvals ? { ...policy, mode: approvals } : policy;
}

/** How much each mode lets run without asking: ask < safe < all. */
const MODE_RANK: Record<ApprovalMode, number> = { ask: 0, safe: 1, all: 2 };

/**
 * Whether moving a session from `current` to `next` lets more tools run without asking. Only the user
 * may do that: an agent (configure_session) can make a session stricter, never looser, or a prompt
 * injection could switch a session to "allow all" and then message it.
 */
export function loosensApprovals(current: ApprovalMode, next: ApprovalMode): boolean {
  return MODE_RANK[next] > MODE_RANK[current];
}

const READ_ONLY = new Set(['read', 'grep', 'find', 'ls']);
const SHELL = new Set(['bash', 'powershell']);
const PATH_TOOLS = new Set(['read', 'edit', 'write', 'grep', 'find', 'ls']);
/** Tools whose `path` argument names a file they are about to change. */
const WRITE_PATH_TOOLS = new Set(['edit', 'write', 'apply_patch', 'multiedit', 'patch']);
/** Our own tools: they never touch the machine on their own, so they are always allowed. */
const INTERNAL_TOOLS = new Set([
  'ask_user',
  // They read names and states, or show the user a card: nothing changes until the user clicks.
  'list_capabilities',
  'request_capability',
  'suggest_next_steps',
  'link_sessions',
  'task',
  'start_session',
  'message_session',
  // A lead handing work to another lead: the orchestrator to a change master, and a change master to the orchestrator.
  'message_change_master',
  'message_orchestrator',
  'rename_session',
  'archive_sessions',
  // Stopping another session's turn ends howlness's own work on it, not the machine: its files stay.
  'stop_session',
  'list_sessions',
  // Other sessions: reading them, waiting for them and changing their model/effort/mode only touch howlness's own state.
  'read_session',
  'read_session_artifacts',
  'wait_for_session',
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
  // OpenSpec (features/openspec): a read-only digest, and starting a stage session (gated by the engine, like start_session).
  'openspec_status',
  'openspec_run_stage',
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
const UI_TOOLS = new Set([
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

/** Whether a shell command matches a deny pattern, judged on its code (see `shellCode`), not on the data it quotes. */
export function commandMatchesPattern(command: string, pattern: string): boolean {
  return matchesPattern(shellCode(command), pattern);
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
 * Policy decision before any UI is involved. `ask` means the caller surfaces an
 * approval card and waits for the user.
 */
export function classify(
  toolName: string,
  input: Record<string, unknown>,
  policy: ApprovalPolicy,
  sessionAllowed: Set<string>,
): PermissionDecision {
  // Deny patterns and secret paths come first: a tool the user allowed for the session or for good
  // ("allow bash") must not also allow the commands and files the user said are never allowed.
  const command = typeof input.command === 'string' ? input.command : '';
  for (const pattern of policy.denyPatterns) {
    if (command && commandMatchesPattern(command, pattern)) return 'deny';
    if (PATH_TOOLS.has(toolName) && typeof input.path === 'string' && matchesPattern(String(input.path), pattern)) return 'deny';
  }

  // Paths that must never be touched by an agent, whatever the mode.
  if (PATH_TOOLS.has(toolName) && typeof input.path === 'string' && isSensitivePath(String(input.path))) {
    return policy.mode === 'ask' ? 'ask' : 'deny';
  }

  if (sessionAllowed.has(toolName) || policy.alwaysAllow.includes(toolName)) return 'allow';

  if (toolName.startsWith('howlness_')) return 'allow';
  if (INTERNAL_TOOLS.has(toolName)) return 'allow';
  if (UI_TOOLS.has(toolName)) return 'allow';
  if (toolName.startsWith('mcp__')) {
    if (policy.mode === 'all') return 'allow';
    return policy.mode === 'safe' ? 'ask' : 'ask';
  }
  if (policy.mode === 'all') return 'allow';
  if (policy.mode === 'safe') {
    if (READ_ONLY.has(toolName)) return 'allow';
    return 'ask';
  }
  return 'ask';
}

/** Why `classify` said `deny`, in words the user can act on. */
export function denialReason(toolName: string, input: Record<string, unknown>, policy: ApprovalPolicy): string {
  const command = typeof input.command === 'string' ? input.command : '';
  const filePath = PATH_TOOLS.has(toolName) && typeof input.path === 'string' ? String(input.path) : '';
  const pattern = policy.denyPatterns.find((entry) => (command && commandMatchesPattern(command, entry)) || (filePath && matchesPattern(filePath, entry)));
  if (pattern) return `it matches "${pattern}" in the "Always denied" list of the approval settings`;
  if (filePath && isSensitivePath(filePath)) return `${filePath} is a protected path (keys, credentials or secrets)`;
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

/** What to do about a refusal, appended to its reason. Neither an approval mode nor "Allow all" lifts these. */
export const READ_ONLY_FIX = 'Fix: no perm setting lifts a read-only review session. Tell the agent not to make this call, or do that step yourself in a normal session.';

/** Fix for a refusal by `classify`: only the user's own deny list and protected paths refuse regardless of the mode. */
export function policyFix(reason: string): string {
  return reason.includes('"Always denied"')
    ? 'Fix: "Allow all" does not override it. Remove that entry from the "Always denied" list in the approval settings, or have the agent do it another way.'
    : 'Fix: "Allow all" does not override it. Have the agent leave that path alone.';
}

export function isSensitivePath(value: string): boolean {
  const text = value.replace(/\\/g, '/').toLowerCase();
  return [
    '/.ssh/',
    '/.gnupg/',
    '/.aws/',
    '/id_rsa',
    '/id_ed25519',
    '/.env',
    '/secrets.json',
    '/credentials',
    '/.git/config',
  ].some((needle) => text.includes(needle)) || text.startsWith('~/.ssh');
}

/**
 * A read-only session (PR reviewers, judges, addressed checks) may read anything
 * but write only in its own output folders. This is enforced in the tool gate of
 * both backends, before the approval policy, so no approval or "allow all" mode
 * can lift it.
 */
export interface ReadOnlyScope {
  /** The session's working folder: relative paths resolve against it. */
  cwd: string;
  /** Folders the session may write in (its review output folder). */
  writableDirs: string[];
}

/** Tools that change files; Copilot reports deletes and moves as their own kinds. */
const MUTATING_PATH_TOOLS = new Set([...WRITE_PATH_TOOLS, 'delete', 'move']);
/** Orchestration tools that would start work outside the read-only gate. */
const SPAWNING_TOOLS = new Set(['start_session', 'message_session', 'message_change_master', 'message_orchestrator', 'rename_session', 'archive_sessions']);
const READ_VERBS = /^(get|list|search|read|fetch|view|query|describe|find|show|lookup|download)(?:[_-]|$)/i;

const GIT_WRITE = /\bgit(?:\s+(?:-[cC]\s+\S+|--?[\w-]+(?:=\S+)?))*\s+(push|commit|add|rm|mv|reset|rebase|merge|cherry-pick|revert|stash|checkout|switch|restore|clean|apply|am|tag|pull|init|clone|config|update-ref|gc|prune|notes|submodule|worktree\s+(?:add|remove|move|prune)|branch\s+(?:-[dDmMcC]|--delete|--move|--copy|--force))\b/i;
const GH_WRITE = /\bgh\s+(?:(?:pr|issue)\s+(?:comment|review|merge|close|reopen|edit|create|ready|lock|unlock|delete|transfer|pin|unpin|develop|checkout)|(?:release|repo|gist|label|secret|variable|workflow|run|project|cache|ruleset)\s+(?:create|delete|edit|upload|fork|rename|archive|set|enable|disable|cancel|rerun|sync|clone|add|remove))\b/i;
const GH_API = /\bgh\s+api\b/i;
const GH_API_WRITE_METHOD = /(?:-X|--method)[\s=]+["']?(POST|PUT|PATCH|DELETE)\b/i;
const GH_API_GET_METHOD = /(?:-X|--method)[\s=]+["']?GET\b/i;
const GH_API_FIELDS = /\s(?:-f|-F|--field|--raw-field|--input)\b/;
const HTTP_WRITE = /\b(?:curl|wget|Invoke-RestMethod|Invoke-WebRequest|irm|iwr)\b[^|;&]*(?:-X\s*["']?(?:POST|PUT|PATCH|DELETE)|-Method\s+["']?(?:Post|Put|Patch|Delete)|--data\b|--data-\w+|\s-d\s|-Body\b|--upload-file|\s-T\s)/i;
const PACKAGE_WRITE = /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|ci|remove|rm|uninstall|update|upgrade|publish|link|unlink)|pip3?\s+(?:install|uninstall)|dotnet\s+(?:add|remove|new)|cargo\s+(?:add|remove|install|publish)|go\s+(?:get|install|mod\s+tidy))\b/i;
/** A file-changing command in command position (start, or after `;`, `&`, `|`, `(` or a backtick). */
const FILE_WRITE = /(?:^|[;&|(`])\s*(?:rm|rmdir|del|erase|rd|mv|move|cp|copy|xcopy|robocopy|ren|rename|mkdir|md|touch|tee|truncate|chmod|chown|ln|Remove-Item|Move-Item|Copy-Item|Rename-Item|New-Item|Set-Content|Add-Content|Out-File|Clear-Content|Tee-Object|ni|ri|mi|cpi|sc|ac)(?=\s|$)|\|\s*(?:Out-File|Set-Content|Add-Content|Tee-Object|tee)\b|\bsed\s+(?:-\w*i|--in-place)|\bperl\s+-\w*i/i;
/** Redirections (not `=>`/`->`); fd duplication (`2>&1`) is skipped below. */
const REDIRECT = /(?<![=\-])(\d?)>>?\s*(&?\d|"[^"]*"|'[^']*'|[^\s|;&<>]+)/g;
/** PowerShell here-string bodies are data, not shell syntax. */
const POWERSHELL_HERE_STRING = /@(['"])\r?\n[\s\S]*?^\s*\1@/gm;

const normalizeDir = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

function insideAny(target: string, scope: ReadOnlyScope): boolean {
  const resolved = normalizeDir(path.resolve(scope.cwd, target));
  return scope.writableDirs.some((dir) => {
    const base = normalizeDir(path.resolve(dir));
    return !!base && (resolved === base || resolved.startsWith(`${base}/`));
  });
}

function pathArgument(input: Record<string, unknown>): string | null {
  for (const key of ['path', 'file_path', 'filePath', 'fileName', 'filename', 'target', 'destination']) {
    if (typeof input[key] === 'string' && input[key]) return input[key] as string;
  }
  const locations = input.locations;
  if (Array.isArray(locations) && locations[0] && typeof (locations[0] as { path?: unknown }).path === 'string') {
    return (locations[0] as { path: string }).path;
  }
  return null;
}

function mentionsWritable(command: string, scope: ReadOnlyScope): boolean {
  const text = command.replace(/\\/g, '/').toLowerCase();
  return scope.writableDirs.some((dir) => {
    const needle = normalizeDir(dir);
    return !!needle && text.includes(needle);
  });
}

function shellDenial(command: string, scope: ReadOnlyScope): string | null {
  if (GIT_WRITE.test(command)) return 'git commands that change the repository are blocked';
  if (GH_WRITE.test(command)) return 'gh commands that change GitHub are blocked';
  if (GH_API.test(command)) {
    const mutation = /\bgraphql\b/i.test(command) && /\bmutation\b/i.test(command);
    const writes = GH_API_WRITE_METHOD.test(command)
      // `gh api` with fields defaults to POST, except for GraphQL queries.
      || (GH_API_FIELDS.test(command) && !GH_API_GET_METHOD.test(command) && !/\bgraphql\b/i.test(command));
    if (mutation || writes) return 'gh api calls that write to GitHub are blocked';
  }
  if (HTTP_WRITE.test(command)) return 'HTTP requests that send data are blocked';
  if (PACKAGE_WRITE.test(command)) return 'installing or changing packages is blocked';
  const shell = command.replace(POWERSHELL_HERE_STRING, ' ');
  const writable = mentionsWritable(shell, scope);
  if (FILE_WRITE.test(shell) && !writable) return 'shell commands that change files outside the review folder are blocked';
  for (const match of shell.matchAll(REDIRECT)) {
    const target = match[2]!.replace(/^["']|["']$/g, '');
    if (/^&?\d$/.test(target)) continue;
    if (/^(?:\$null|nul|\/dev\/null)$/i.test(target)) continue;
    if (insideAny(target, scope)) continue;
    return 'redirecting output into a file outside the review folder is blocked';
  }
  return null;
}

/**
 * Why a read-only session may not make this call, or null when it may. Reads,
 * searches and read-only shell commands pass through to the normal policy;
 * anything that would change the repository, push, or post is refused.
 *
 * Like every gate in this process it is a guardrail, not a sandbox: it covers
 * the file tools, the shell commands a reviewer would realistically run, MCP
 * tools and the orchestration tools.
 */
export function readOnlyDenial(
  toolName: string,
  input: Record<string, unknown>,
  scope: ReadOnlyScope | null | undefined,
  title = '',
): string | null {
  if (!scope) return null;
  const refuse = (what: string) => `This is a read-only review session: ${what}. Write only in ${scope.writableDirs.join(', ') || 'no folder'}; never change the repository, push, or post to GitHub.`;
  if (MUTATING_PATH_TOOLS.has(toolName)) {
    const target = pathArgument(input);
    if (!target || !insideAny(target, scope)) return refuse(`${toolName} outside the review folder is blocked`);
    return null;
  }
  if (SHELL.has(toolName)) {
    const command = typeof input.command === 'string' ? input.command : '';
    const reason = shellDenial(command, scope);
    return reason ? refuse(reason) : null;
  }
  // A name is a label the user sees, not a change to the machine: renaming
  // itself is fine, renaming other sessions is still coordination.
  if (toolName === 'rename_session' && !input.session_id) return null;
  if (SPAWNING_TOOLS.has(toolName)) return refuse(`${toolName} is blocked`);
  if (toolName === 'task' && input.read_only !== true) return refuse('a sub-agent must be started with read_only: true');
  if (toolName.startsWith('mcp__')) {
    const name = toolName.split('__').pop() ?? '';
    return READ_VERBS.test(name) ? null : refuse(`the MCP tool ${name} may write`);
  }
  // Copilot reports MCP and other tools it cannot classify as a generic kind: judge the title.
  if (toolName === 'tool' || toolName === 'mode') {
    const words = title.toLowerCase().replace(/pull[\s_-]?requests?/g, 'pr').split(/[^a-z0-9]+/).filter(Boolean);
    if (words.some((word) => WRITE_WORDS.has(word))) return refuse(`${title || toolName} may write`);
    return words.some((word) => READ_WORDS.has(word)) ? null : refuse(`${title || toolName} may write`);
  }
  return null;
}

const WRITE_WORDS = new Set([
  'create', 'add', 'update', 'delete', 'remove', 'merge', 'push', 'post', 'submit', 'write', 'edit', 'comment', 'reply',
  'close', 'reopen', 'assign', 'set', 'approve', 'dismiss', 'resolve', 'request', 'publish', 'upload', 'transition', 'fork',
]);
const READ_WORDS = new Set(['get', 'list', 'search', 'read', 'fetch', 'view', 'query', 'describe', 'find', 'show', 'lookup', 'download']);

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
  if (WRITE_PATH_TOOLS.has(toolName) && mentions(input.path)) return NOTES_DENIAL;
  return null;
}

/**
 * Why a Copilot session may not run a tool its preset leaves out: a preset with a tool list (Explorer) or
 * excluded tools (Code reviewer) promises not to change files or run commands, and the CLI has every tool.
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

/** What an agent cannot do, from its tool list: what a lead must know before it hands the agent work. */
export function presetLimits(preset: { name: string; tools?: string[]; excludeTools?: string[] }): string[] {
  const out: string[] = [];
  if (presetToolDenial(preset, 'edit')) out.push('cannot change files');
  if (presetToolDenial(preset, 'bash')) out.push('cannot run commands');
  return out;
}
