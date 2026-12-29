import { ARTIFACT_TOOLS, runArtifactTool, type ArtifactToolHost } from './artifact-tools.js';
import type { ToolImageBlock } from './tool-images.js';
import { VERSION } from './paths.js';
import { redactText } from './secrets.js';

/**
 * The engine's MCP endpoint for Copilot CLI sessions: the same custom tools PI sessions get (artifacts, and for leads
 * the session and OpenSpec tools), reached over MCP's Streamable HTTP transport (`POST /mcp/<sessionId>`, plain JSON
 * answers, no server-sent stream). Each session gets its own token, so a session can only act as itself.
 */
export const MCP_SERVER_NAME = 'howlness';

/** What a tool run over MCP answers: the text, and any pictures it made (a screenshot), as MCP image blocks. */
export interface McpToolResult {
  text: string;
  images?: ToolImageBlock[];
  isError?: boolean;
}

/** What the endpoint serves for one session: a list of tools and a way to run one. */
export interface McpToolHost {
  tools(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
  /** The text the agent sees (a bare string, or a result with images); a failure is a sentence, or a throw (reported as an error result). */
  call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string | McpToolResult>;
}

/** The artifact tools as an MCP tool host. */
export function artifactMcpTools(host: ArtifactToolHost): McpToolHost {
  return {
    tools: () => ARTIFACT_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: { type: 'object', properties: tool.properties, required: tool.required },
    })),
    call: async (name, args) => runArtifactTool(name, host, args),
  };
}

/** Several hosts as one; the first host that has a tool of a name runs it. */
export function combineMcpTools(...hosts: McpToolHost[]): McpToolHost {
  return {
    tools: () => {
      const seen = new Set<string>();
      return hosts.flatMap((host) => host.tools()).filter((tool) => !seen.has(tool.name) && !!seen.add(tool.name));
    },
    call: (name, args, signal) => {
      const owner = hosts.find((host) => host.tools().some((tool) => tool.name === name));
      return owner ? owner.call(name, args, signal) : Promise.reject(new Error(`Unknown tool: ${name}`));
    },
  };
}

/**
 * The names the Copilot CLI shows for one of the engine's own MCP tools: `howlness-<tool>`, `mcp__howlness__<tool>`,
 * `howlness(<tool>)` or `howlness/<tool>`. Returns the bare tool name, or null for a tool of another server.
 */
export function ownMcpToolName(name: string | undefined): string | null {
  const match = /^(?:mcp__)?howlness(?:__|-|\/|\()([A-Za-z0-9_]+)\)?$/i.exec((name ?? '').trim());
  return match ? match[1]!.toLowerCase() : null;
}

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

type JsonRpcResponse = { jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

const reply = (id: JsonRpcRequest['id'], result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id: id ?? null, result });
const failure = (id: JsonRpcRequest['id'], code: number, message: string): JsonRpcResponse => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function answer(request: JsonRpcRequest, host: McpToolHost, signal?: AbortSignal): Promise<JsonRpcResponse | null> {
  if (!request || typeof request !== 'object' || typeof request.method !== 'string') return failure(request?.id, -32600, 'Invalid request');
  // A notification (no id) gets no answer.
  const isNotification = request.id === undefined;
  switch (request.method) {
    case 'initialize': {
      const wanted = typeof request.params?.protocolVersion === 'string' ? request.params.protocolVersion : PROTOCOLS[0]!;
      return reply(request.id, {
        protocolVersion: PROTOCOLS.includes(wanted) ? wanted : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: MCP_SERVER_NAME, version: VERSION },
        instructions: 'Howlness tools: publish mockups, images, HTML prototypes, reports and plans to the repo\'s Workspace artifacts tab instead of the repo; leads also start and message sessions and read OpenSpec changes.',
      });
    }
    case 'ping':
      return reply(request.id, {});
    case 'tools/list':
      return reply(request.id, { tools: host.tools() });
    case 'tools/call': {
      const name = typeof request.params?.name === 'string' ? request.params.name : '';
      if (!host.tools().some((tool) => tool.name === name)) return failure(request.id, -32602, `Unknown tool: ${name}`);
      const args = request.params?.arguments && typeof request.params.arguments === 'object' ? request.params.arguments as Record<string, unknown> : {};
      try {
        const result = await host.call(name, args, signal);
        const { text: raw, images = [], isError = false } = typeof result === 'string' ? { text: result } : result;
        // Howlness's own tools answer the Copilot CLI through here: stored values and unmistakable credentials stop here.
        const text = redactText(raw);
        return reply(request.id, {
          content: [...images.map((image) => ({ type: 'image', data: image.data, mimeType: image.mimeType })), { type: 'text', text }],
          isError: isError || /^That did not work:/.test(text),
        });
      } catch (error) {
        return reply(request.id, { content: [{ type: 'text', text: redactText(`That did not work: ${error instanceof Error ? error.message : String(error)}`) }], isError: true });
      }
    }
    default:
      return isNotification ? null : failure(request.id, -32601, `Method not found: ${request.method}`);
  }
}

/** Answers one POSTed JSON-RPC message or batch; null when there is nothing to send back (only notifications). `signal` ends calls that wait (the client dropped the request). */
export async function handleMcp(body: unknown, host: McpToolHost, signal?: AbortSignal): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(body)) {
    const answers = (await Promise.all(body.map((item) => answer(item as JsonRpcRequest, host, signal)))).filter((item): item is JsonRpcResponse => !!item);
    return answers.length ? answers : null;
  }
  if (!body || typeof body !== 'object') return failure(null, -32700, 'Parse error');
  return answer(body as JsonRpcRequest, host, signal);
}
