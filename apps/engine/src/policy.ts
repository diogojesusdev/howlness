import type { ApprovalPolicy } from '@howlness/protocol';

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
}

export type PermissionDecision = 'allow' | 'deny' | 'ask';

/** The four answers the approval card offers. */
export type ApprovalAnswer = 'allow_once' | 'allow_session' | 'allow_always' | 'deny';

const READ_ONLY = new Set(['read', 'grep', 'find', 'ls']);
const SHELL = new Set(['bash', 'powershell']);
const PATH_TOOLS = new Set(['read', 'edit', 'write', 'grep', 'find', 'ls']);
/** Tools whose `path` argument names a file they are about to change. */
const WRITE_PATH_TOOLS = new Set(['edit', 'write', 'apply_patch', 'multiedit', 'patch']);
/** Our own tools: they never touch the machine on their own, so they are always allowed. */
const INTERNAL_TOOLS = new Set([
  'ask_user',
  'suggest_next_steps',
  'link_sessions',
  'task',
  'start_session',
  'message_session',
  'rename_session',
  'archive_sessions',
  'list_sessions',
  // The visible plan: it only writes the session's own goal and todo list.
  'set_goal',
  'todo_write',
  // Reads the harness source; applying a change still goes through the restart path.
  'harness_status',
  // Reads the user's own notes; nothing may write them.
  'read_my_notes',
  // Names the session with an emoji: a label, not a change to the machine.
  'set_session_emoji',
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
  try {
    return new RegExp(`^.*${escaped}.*$`, 'i').test(text);
  } catch {
    return text.toLowerCase().includes(pattern.toLowerCase());
  }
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
  if (sessionAllowed.has(toolName) || policy.alwaysAllow.includes(toolName)) return 'allow';

  const command = typeof input.command === 'string' ? input.command : '';
  for (const pattern of policy.denyPatterns) {
    if (command && matchesPattern(command, pattern)) return 'deny';
    if (PATH_TOOLS.has(toolName) && typeof input.path === 'string' && matchesPattern(String(input.path), pattern)) return 'deny';
  }

  // Paths that must never be touched by an agent, whatever the mode.
  if (PATH_TOOLS.has(toolName) && typeof input.path === 'string' && isSensitivePath(String(input.path))) {
    return policy.mode === 'ask' ? 'ask' : 'deny';
  }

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
