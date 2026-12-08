import type { ApprovalPolicy } from '@howlness/protocol';
import type { ExtensionFactory } from '@earendil-works/pi-coding-agent';

export interface PermissionRequest {
  toolName: string;
  input: Record<string, unknown>;
  title: string;
  runId: string;
  callId: string;
}

export type PermissionDecision = 'allow' | 'deny' | 'ask';

const READ_ONLY = new Set(['read', 'grep', 'find', 'ls']);
const SHELL = new Set(['bash', 'powershell']);
const PATH_TOOLS = new Set(['read', 'edit', 'write', 'grep', 'find', 'ls']);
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

export interface ApprovalGate {
  request(request: PermissionRequest): Promise<'allow_once' | 'allow_session' | 'allow_always' | 'deny'>;
}

/**
 * PI extension that gates every tool call. Denials reach the model as a tool
 * error with the reason, so it can adapt instead of retrying blindly.
 */
export function permissionExtension(options: {
  runId: () => string;
  policy: ApprovalPolicy;
  classify: (toolName: string, input: Record<string, unknown>) => PermissionDecision;
  request: (request: PermissionRequest) => Promise<'allow_once' | 'allow_session' | 'allow_always' | 'deny'>;
}): ExtensionFactory {
  return (pi) => {
    pi.on('tool_call', async (event) => {
      const toolName = (event as { toolName?: string }).toolName ?? 'unknown';
      const input = ((event as { input?: unknown }).input ?? {}) as Record<string, unknown>;
      const callId = (event as { toolCallId?: string }).toolCallId ?? '';
      const decision = options.classify(toolName, input);
      if (decision !== 'ask') {
        return decision === 'deny'
          ? { block: true, reason: `The user's policy blocks this tool (${toolName}).` }
          : undefined;
      }
      const title = describeTool(toolName, input);
      const answer = await options.request({
        toolName,
        input,
        title,
        runId: options.runId(),
        callId,
      });
      if (answer === 'deny') {
        return {
          block: true,
          reason: 'The user denied this tool call. Do not retry it; explain what you would need or ask another way.',
        };
      }
      return undefined;
    });
  };
}
