import fs from 'node:fs';
import path from 'node:path';
import { addToolResult, emptyContext, scaleContext, tokensOfText, type CallCosts, type CallTokens, type ContextSize } from '../cost-split.js';
import { copilotHome } from './resources.js';

/**
 * Every model call of a Copilot CLI session with its tokens, credits and what was in its context, read from the CLI's own
 * `events.jsonl`. The log grows during a session, so a reader keeps its place and only parses what is new. Nothing but
 * sizes leaves this file.
 */

const NANO = 1e9;
const MAX_READ = 400 * 1024 * 1024;

export interface CopilotLogCall {
  /** 1-based place of the call in the log: with the CLI session id it names the call for good. */
  n: number;
  at: number;
  /** The user messages the log held before it: what groups the calls of a turn nobody watched. */
  turn: number;
  subagent: boolean;
  model: string | null;
  effort: string | null;
  window: number | null;
  tokens: CallTokens;
  credits: number;
  costs: CallCosts;
  ms: number | null;
  context: ContextSize;
}

type Json = Record<string, unknown>;
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const obj = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {});

/** The credits of one record by kind of token. The CLI lists a price per batch of tokens for each. */
function creditSplit(details: unknown): CallCosts {
  const costs: CallCosts = [0, 0, 0, 0];
  for (const entry of Array.isArray(details) ? details as Json[] : []) {
    const type = str(entry.tokenType).toLowerCase();
    const index = type.includes('read') ? 2 : type.includes('write') ? 3 : type.includes('output') ? 1 : 0;
    costs[index] += (num(entry.tokenCount) * num(entry.costPerBatch)) / (num(entry.batchSize) || 1);
  }
  return costs;
}

export class CopilotLogParser {
  #calls = 0;
  #turn = 0;
  /** What each conversation holds: the session's own under '', a sub-agent's under its id. */
  #contexts = new Map<string, ContextSize>();
  #tools = new Map<string, { name: string; mcp: boolean }>();

  #context(agent: string): ContextSize {
    let size = this.#contexts.get(agent);
    if (!size) this.#contexts.set(agent, size = emptyContext());
    return size;
  }

  /** Takes one line of the log; returns the call when the line is one. */
  line(text: string): CopilotLogCall | null {
    if (!text) return null;
    // Cheap test first: most of a log is permission and hook events this does not need.
    const type = /"type":"([\w.]+)"/.exec(text.slice(0, 200))?.[1] ?? '';
    if (!WANTED.has(type)) return null;
    let event: Json;
    try {
      event = JSON.parse(text) as Json;
    } catch {
      return null;
    }
    const agent = str(event.agentId);
    const data = obj(event.data);
    const context = this.#context(agent);
    switch (type) {
      case 'system.message':
        context.parts[3] = tokensOfText(str(data.content));
        return null;
      case 'instruction.update':
        context.parts[3] += tokensOfText(str(data.content));
        return null;
      case 'user.message':
        if (!agent) this.#turn += 1;
        {
          const text = str(data.transformedContent) || str(data.content);
          // howlness's instructions reach the CLI inside a message (see `harnessBlock`): they are system prompt, not the user's.
          const instructions = /<harness_instructions>[\s\S]*?<\/harness_instructions>/.exec(text)?.[0].length ?? 0;
          context.parts[3] += Math.ceil(instructions / 4);
          context.parts[4] += Math.ceil((text.length - instructions) / 4);
        }
        return null;
      case 'assistant.message':
        context.parts[4] += tokensOfText(str(data.content));
        for (const request of Array.isArray(data.toolRequests) ? data.toolRequests as Json[] : []) {
          context.parts[1] += tokensOfText(`${str(request.name)}${JSON.stringify(request.arguments ?? {})}`);
        }
        return null;
      case 'tool.execution_start':
        this.#tools.set(str(data.toolCallId), { name: str(data.mcpServerName) === 'howlness' ? str(data.mcpToolName) : str(data.toolName), mcp: !!data.mcpServerName && data.mcpServerName !== 'howlness' });
        return null;
      case 'tool.execution_complete': {
        const id = str(data.toolCallId);
        const tool = this.#tools.get(id);
        this.#tools.delete(id);
        addToolResult(context, tool?.name ?? '', tokensOfText(str(obj(data.result).content) || str(obj(data.error).message)), tool?.mcp);
        return null;
      }
      case 'session.compaction_complete': {
        // The summary is a model call of its own, billed here and in no usage record.
        const used = obj(data.compactionTokensUsed);
        const call = num(obj(used.copilotUsage).totalNanoAiu) > 0 ? this.#call(event, agent, { ...used, reasoningEffort: data.reasoningEffort }, context) : null;
        if (data.success === false) return call;
        const fresh = emptyContext();
        fresh.parts[3] = context.parts[3];
        fresh.parts[4] = tokensOfText(str(data.summaryContent));
        this.#contexts.set(agent, fresh);
        return call;
      }
      default:
        return this.#call(event, agent, obj(data.usage), context);
    }
  }

  #call(event: Json, agent: string, usage: Json, context: ContextSize): CopilotLogCall | null {
    this.#calls += 1;
    const billed = obj(usage.copilotUsage);
    const prompt = num(usage.inputTokens);
    const cacheRead = num(usage.cacheReadTokens);
    const cacheWrite = num(usage.cacheWriteTokens);
    const at = Date.parse(str(event.timestamp));
    if (!Number.isFinite(at)) return null;
    return {
      n: this.#calls,
      at,
      turn: this.#turn,
      subagent: !!agent,
      model: str(usage.model) || null,
      effort: str(usage.reasoningEffort) || null,
      window: num(usage.maxPromptTokens) || null,
      tokens: [Math.max(0, prompt - cacheRead - cacheWrite), num(usage.outputTokens), cacheRead, cacheWrite,
        typeof usage.reasoningTokens === 'number' ? Math.max(0, usage.reasoningTokens) : -1],
      credits: num(billed.totalNanoAiu) / NANO,
      costs: creditSplit(billed.tokenDetails),
      ms: num(usage.duration) || null,
      context: scaleContext(context, prompt, num(usage.toolTokenCount)),
    };
  }
}

const WANTED = new Set(['system.message', 'instruction.update', 'user.message', 'assistant.message', 'tool.execution_start',
  'tool.execution_complete', 'session.compaction_complete', 'session.usage_record']);

/** Reads the new part of a session's log on every `read`. */
export class CopilotLogReader {
  readonly #file: string;
  #parser = new CopilotLogParser();
  #offset = 0;
  /** The bytes of a last line the CLI is still writing. */
  #rest = Buffer.alloc(0);

  constructor(file: string) {
    this.#file = file;
  }

  read(): CopilotLogCall[] {
    let fd: number;
    try {
      fd = fs.openSync(this.#file, 'r');
    } catch {
      return [];
    }
    try {
      const { size } = fs.fstatSync(fd);
      // A log that shrank is another file under the same name: start over. The ledger knows which calls it has.
      if (size < this.#offset) {
        this.#offset = 0;
        this.#rest = Buffer.alloc(0);
        this.#parser = new CopilotLogParser();
      }
      if (size === this.#offset || size - this.#offset > MAX_READ) return [];
      const chunk = Buffer.alloc(size - this.#offset);
      const read = fs.readSync(fd, chunk, 0, chunk.length, this.#offset);
      this.#offset += read;
      const bytes = Buffer.concat([this.#rest, chunk.subarray(0, read)]);
      const end = bytes.lastIndexOf(10);
      this.#rest = Buffer.from(bytes.subarray(end + 1));
      if (end < 0) return [];
      return bytes.toString('utf8', 0, end).split('\n').flatMap((line) => this.#parser.line(line) ?? []);
    } finally {
      fs.closeSync(fd);
    }
  }
}

/** The log of a CLI session, or null when there is none to read (the test double never reads the developer's). */
export function copilotLogFile(sessionId: string | null | undefined): string | null {
  if (!sessionId || !/^[\w-]{1,80}$/.test(sessionId)) return null;
  const fixture = process.env.HOWLNESS_COPILOT_LOG_DIR;
  if (process.env.HOWLNESS_COPILOT_ACP_ENTRY && !fixture) return null;
  return path.join(fixture ?? path.join(copilotHome(), 'session-state'), sessionId, 'events.jsonl');
}
