import type { ToolGroup } from '@howlness/protocol';
import { COST_PARTS, TOOL_GROUPS } from '@howlness/protocol';

/**
 * How the cost of a model call is divided over what was in it (docs/COST-METRICS.md, section 3). A provider bills tokens,
 * not kinds of content, so the split of what was read is an estimate: the length of each part, scaled to the reported total.
 */

const CHARS_PER_TOKEN = 4;
const IMAGE_TOKENS = 1500;

export const tokensOfText = (text: string | null | undefined): number => Math.ceil((text?.length ?? 0) / CHARS_PER_TOKEN);

/** Estimated tokens of a context: tool results, tool calls, tool definitions, system prompt, messages. */
export type ContextParts = [results: number, calls: number, definitions: number, system: number, messages: number];

export interface ContextSize {
  parts: ContextParts;
  /** The tool results by kind of tool, one figure per `TOOL_GROUPS` entry. */
  tools: number[];
}

export const emptyContext = (): ContextSize => ({ parts: [0, 0, 0, 0, 0], tools: TOOL_GROUPS.map(() => 0) });

const FILES = /^(read|view|edit|write|create|apply_patch|str_replace|multi_?edit|ls|list_dir|show_file)/;
const SHELL = /^(bash|powershell|shell|read_bash|write_bash|stop_bash|read_powershell|write_powershell|start_command|command_output|terminal|exec)/;
const SEARCH = /^(grep|rg|glob|find|search_code|tool_search)/;

export function toolGroup(name: string, mcp = false): ToolGroup {
  const plain = name.toLowerCase().replace(/^mcp__howlness__|^howlness-/, '');
  if (plain.startsWith('web_') || plain === 'webfetch' || plain === 'fetch') return 'web';
  if (plain.startsWith('ui_')) return 'browser';
  if (mcp || plain.startsWith('mcp_')) return 'mcp';
  if (SHELL.test(plain)) return 'shell';
  if (SEARCH.test(plain)) return 'search';
  if (FILES.test(plain)) return 'files';
  return 'other';
}

export function addToolResult(size: ContextSize, name: string, tokens: number, mcp = false): void {
  size.parts[0] += tokens;
  size.tools[TOOL_GROUPS.indexOf(toolGroup(name, mcp))]! += tokens;
}

/**
 * Scales the measured parts to the prompt size the backend reported. A reported size of the tool definitions is taken as it
 * is and only the rest is scaled.
 */
export function scaleContext(size: ContextSize, prompt: number, definitions?: number | null): ContextSize {
  const known = definitions != null && definitions > 0 ? Math.min(definitions, prompt) : null;
  const [results, calls, defs, system, messages] = size.parts;
  const rest = results + calls + system + messages + (known === null ? defs : 0);
  const factor = rest > 0 ? (prompt - (known ?? 0)) / rest : 0;
  const scaled = (value: number) => Math.round(value * factor);
  // Nothing was measured beside the definitions: what is left is the prompt itself.
  const unexplained = rest > 0 ? 0 : prompt - (known ?? 0);
  return {
    parts: [scaled(results), scaled(calls), known ?? scaled(defs), scaled(system), scaled(messages) + unexplained],
    tools: size.tools.map(scaled),
  };
}

interface Block { type?: string; text?: string; thinking?: string; name?: string; arguments?: unknown }
export interface ContextMessage { role?: string; content?: unknown; toolName?: string; summary?: unknown }

const sizes = new WeakMap<object, { text: number; calls: number }>();

function messageSize(message: ContextMessage): { text: number; calls: number } {
  const known = sizes.get(message);
  if (known) return known;
  const size = { text: 0, calls: 0 };
  if (typeof message.content === 'string') size.text = tokensOfText(message.content);
  else if (Array.isArray(message.content)) {
    for (const block of message.content as Block[]) {
      if (block.type === 'toolCall') size.calls += tokensOfText(`${block.name ?? ''}${JSON.stringify(block.arguments ?? {})}`);
      else if (block.type === 'image') size.text += IMAGE_TOKENS;
      else size.text += tokensOfText(block.text ?? block.thinking);
    }
  }
  if (typeof message.summary === 'string') size.text += tokensOfText(message.summary);
  sizes.set(message, size);
  return size;
}

/** The parts of a PI context, measured just before it is sent. */
export function measureMessages(messages: ContextMessage[], system: string, definitions: number): ContextSize {
  const size = emptyContext();
  size.parts[2] = definitions;
  size.parts[3] = tokensOfText(system);
  for (const message of messages) {
    const { text, calls } = messageSize(message);
    if (message.role === 'toolResult') addToolResult(size, message.toolName ?? '', text, (message.toolName ?? '').startsWith('mcp__'));
    else if (message.role === 'system') size.parts[3] += text;
    else size.parts[4] += text;
    size.parts[1] += calls;
  }
  return size;
}

/** Tokens of a call: read in full, written, read from the cache, written to the cache, and reasoning when reported (else -1). */
export type CallTokens = [input: number, output: number, cacheRead: number, cacheWrite: number, reasoning: number];
/** The same four kinds of token in money. */
export type CallCosts = [input: number, output: number, cacheRead: number, cacheWrite: number];

/** What each kind of token costs against plain input, for a call whose bill is one figure. */
const USUAL_PRICES: CallCosts = [1, 5, 0.1, 1.25];

export function costsOf(total: number, tokens: CallTokens, reported?: CallCosts | null): CallCosts {
  const weights = reported && reported.some((value) => value > 0)
    ? reported
    : USUAL_PRICES.map((price, index) => price * tokens[index]!) as CallCosts;
  const sum = weights.reduce((all, value) => all + value, 0);
  return sum > 0 ? weights.map((value) => (value / sum) * total) as CallCosts : [total, 0, 0, 0];
}

/** One figure per `COST_PARTS` entry; they add up to the cost of the call. */
export function splitCost(costs: CallCosts, tokens: CallTokens, context: ContextParts | null | undefined): number[] {
  const parts = COST_PARTS.map(() => 0);
  const read = costs[0] + costs[2] + costs[3];
  const size = context?.reduce((sum, value) => sum + value, 0) ?? 0;
  if (context && size > 0) context.forEach((value, index) => { parts[index] = (value / size) * read; });
  else parts[4] = read;
  const reasoning = tokens[4] > 0 && tokens[1] > 0 ? Math.min(1, tokens[4] / tokens[1]) : 0;
  parts[5] = costs[1] * (1 - reasoning);
  parts[6] = costs[1] * reasoning;
  return parts;
}
