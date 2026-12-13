import type { CliToolMode, CliToolSetting, UsageEntry } from '@howlness/protocol';
import { cliInvocations, cliToolMode } from './cli-tools.js';

/**
 * What a session used besides its own tools, as the engine sees each tool call: the CLI tools its shell commands ran
 * (with the mode that applied and whether that mode let the command through) and the MCP servers whose tools it called.
 * Calls fold into one entry per command group or server, so the record stays small however long the session runs.
 */

/** One call, before it is folded into the record. */
export interface UsageEvent {
  kind: 'cli' | 'mcp';
  name: string;
  detail: string;
  mode?: CliToolMode;
  outcome?: 'allowed' | 'refused';
}

const SHELL_TOOLS = new Set(['bash', 'powershell']);
/** Tools whose command names a service and an operation (`aws ec2 describe-instances`, `gh pr view`). */
const TWO_WORD = new Set(['aws', 'gh']);

/** The command group of an invocation as the classifier shortened it: "kubectl delete pod web" -> "delete". */
export function commandGroup(tool: string, command: string): string {
  const words = command.trim().split(/\s+/).filter((word) => word && !word.startsWith('-'));
  // The first word is the tool itself (or a path to it).
  const rest = words.slice(1);
  return rest.slice(0, TWO_WORD.has(tool) ? 2 : 1).join(' ') || '(no subcommand)';
}

/** `mcp__server__tool` -> the server and the tool; null for any other tool name. */
export function mcpCall(toolName: string): { server: string; tool: string } | null {
  const match = /^mcp__(.+?)__(.+)$/.exec(toolName);
  return match ? { server: match[1]!, tool: match[2]! } : null;
}

/** The usage one tool call makes: a CLI event per tool invocation in a shell command, or one MCP event. */
export function usageOf(
  toolName: string,
  input: Record<string, unknown>,
  settings: Record<string, CliToolSetting> | undefined,
  refused: boolean,
): UsageEvent[] {
  const mcp = mcpCall(toolName);
  if (mcp) return [{ kind: 'mcp', name: mcp.server, detail: mcp.tool }];
  if (!SHELL_TOOLS.has(toolName)) return [];
  const command = typeof input.command === 'string' ? input.command : '';
  if (!command) return [];
  const events = new Map<string, UsageEvent>();
  for (const call of cliInvocations(command)) {
    const mode = cliToolMode(settings, call.tool);
    // A refusal names one tool: every invocation of a refused command that the mode would have stopped counts as refused.
    const stopped = refused && (mode === 'disabled' || (mode === 'read-only' && call.access !== 'read'));
    const event: UsageEvent = { kind: 'cli', name: call.tool, detail: commandGroup(call.tool, call.command), mode, outcome: stopped ? 'refused' : 'allowed' };
    events.set(`${event.name}|${event.detail}|${event.outcome}`, event);
  }
  return [...events.values()];
}

/** Keeps the record bounded: the entries a long session adds are command groups, so this is rarely reached. */
export const MAX_USAGE_ENTRIES = 80;

/** The list after one more call: the matching entry counted again, or a new one. */
export function logUsage(list: UsageEntry[] | undefined, event: UsageEvent, at: string): UsageEntry[] {
  const next = [...(list ?? [])];
  const same = (entry: UsageEntry) => entry.name === event.name && (event.kind === 'mcp' || (entry.detail === event.detail && entry.outcome === event.outcome));
  const index = next.findIndex(same);
  if (index >= 0) {
    const entry = next[index]!;
    next[index] = { ...entry, detail: event.kind === 'mcp' ? event.detail : entry.detail, mode: event.mode ?? entry.mode, outcome: event.outcome ?? entry.outcome, last: at, count: entry.count + 1 };
  } else {
    next.push({
      name: event.name,
      detail: event.detail,
      ...(event.mode ? { mode: event.mode } : {}),
      ...(event.outcome ? { outcome: event.outcome } : {}),
      first: at,
      last: at,
      count: 1,
    });
  }
  return next.slice(-MAX_USAGE_ENTRIES);
}
