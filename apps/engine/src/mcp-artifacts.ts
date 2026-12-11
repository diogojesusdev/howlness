import { ARTIFACT_TOOLS, runArtifactTool, type ArtifactToolHost } from './artifact-tools.js';
import { VERSION } from './paths.js';

/**
 * The engine's MCP endpoint for Copilot CLI sessions: the same artifact tools PI sessions get, reached over MCP's
 * Streamable HTTP transport (`POST /mcp/<sessionId>`, plain JSON answers, no server-sent stream). Each session gets
 * its own token, so a session can only publish as itself.
 */
export const MCP_SERVER_NAME = 'howlness';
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

function answer(request: JsonRpcRequest, host: ArtifactToolHost): JsonRpcResponse | null {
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
        instructions: 'Howlness artifacts: publish mockups, images, HTML prototypes, reports and plans to the repo\'s Artifacts tab instead of the repo.',
      });
    }
    case 'ping':
      return reply(request.id, {});
    case 'tools/list':
      return reply(request.id, {
        tools: ARTIFACT_TOOLS.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: { type: 'object', properties: tool.properties, required: tool.required },
        })),
      });
    case 'tools/call': {
      const name = typeof request.params?.name === 'string' ? request.params.name : '';
      if (!ARTIFACT_TOOLS.some((tool) => tool.name === name)) return failure(request.id, -32602, `Unknown tool: ${name}`);
      const args = request.params?.arguments && typeof request.params.arguments === 'object' ? request.params.arguments as Record<string, unknown> : {};
      const text = runArtifactTool(name, host, args);
      return reply(request.id, { content: [{ type: 'text', text }], isError: /^That did not work:/.test(text) });
    }
    default:
      return isNotification ? null : failure(request.id, -32601, `Method not found: ${request.method}`);
  }
}

/** Answers one POSTed JSON-RPC message or batch; null when there is nothing to send back (only notifications). */
export function handleMcp(body: unknown, host: ArtifactToolHost): JsonRpcResponse | JsonRpcResponse[] | null {
  if (Array.isArray(body)) {
    const answers = body.map((item) => answer(item as JsonRpcRequest, host)).filter((item): item is JsonRpcResponse => !!item);
    return answers.length ? answers : null;
  }
  if (!body || typeof body !== 'object') return failure(null, -32700, 'Parse error');
  return answer(body as JsonRpcRequest, host);
}
