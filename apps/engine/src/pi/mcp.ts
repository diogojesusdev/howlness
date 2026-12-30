import path from 'node:path';
import type { McpTestResult } from '@howlness/protocol';
import type { ExtensionFactory, LoadedMcpConfig, McpServerEntry } from '@earendil-works/pi-coding-agent';
import { expandMcpEnv, expandedMcpServerConfig, getMcpServer, sessionMcpConfig } from '../mcp.js';
import { paths, VERSION } from '../paths.js';

/**
 * PI's CLI loads codemode, tool_search and MCP as built-in extensions. SDK sessions
 * do not, so every session that should see MCP tools gets these factories.
 * `requested` names the on-request servers this session asked for (see `sessionMcpConfig`).
 */
export async function mcpExtensionFactories(cwd: string, requested: string[] = [], scopeId?: string | null): Promise<ExtensionFactory[]> {
  // Loaded here, not at the top of the file: the Copilot-only install does not have these packages.
  const { createCodemodeExtension, createMcpExtension, createToolSearchExtension } = await import('@earendil-works/pi-coding-agent');
  return [
    createCodemodeExtension(),
    createToolSearchExtension(),
    createMcpExtension({
      loadConfig: (): LoadedMcpConfig => {
        const loaded = sessionMcpConfig(cwd, requested, scopeId);
        return {
          servers: loaded.servers.map((server) => ({
            name: server.name,
            source: server.source,
            scope: server.scope === 'user' || server.scope === 'plugin' ? 'global' : 'project',
            config: server.config,
          })) as McpServerEntry[],
          errors: loaded.errors,
        };
      },
      startupWaitMs: 4_000,
      logPath: path.join(paths.root(), 'mcp.log'),
    }),
  ];
}

function expanded(value: string | undefined): string | undefined {
  return value === undefined ? undefined : expandMcpEnv(value);
}

function expandedMap(value: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!value) return undefined;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, expandMcpEnv(entry)]));
}

/**
 * Connect once, list the tools and disconnect. This is the "Test" button: it
 * proves the command, env and URL before the next session runs them.
 */
export async function probeMcpServer(cwd: string, name: string): Promise<McpTestResult> {
  const server = getMcpServer(cwd, name);
  if ((server.origin === 'project' || server.origin === 'plugin') && !server.trusted) {
    return { ok: false, tools: [], error: server.origin === 'plugin' ? 'Trust this plugin server before testing it.' : 'Enable this server for the folder before testing it.' };
  }
  const config = expandedMcpServerConfig(cwd, name);
  let pi: typeof import('@earendil-works/pi-mcp');
  try {
    pi = await import('@earendil-works/pi-mcp');
  } catch {
    return { ok: false, tools: [], error: 'Testing a server needs the PI tooling, which the Copilot-only install does not include.' };
  }
  const { McpClient, StdioTransport, StreamableHttpTransport } = pi;
  const client = new McpClient({
    name: 'howlness',
    version: VERSION,
    requestTimeoutMs: 15_000,
    connectTimeoutMs: 12_000,
  });
  let stdio: InstanceType<typeof StdioTransport> | null = null;
  try {
    if (server.transport === 'stdio') {
      const declared = config.cwd ? expanded(config.cwd)! : '';
      stdio = new StdioTransport({
        command: expanded(config.command) ?? '',
        args: (config.args ?? []).map((arg) => expanded(arg) ?? ''),
        env: expandedMap(config.env),
        cwd: declared
          ? path.isAbsolute(declared) ? declared : path.resolve(cwd, declared)
          : cwd || undefined,
        inheritEnv: true,
        stderr: 'pipe',
      });
      await client.connect(stdio);
    } else {
      const transport = new StreamableHttpTransport({
        url: expanded(config.url) ?? '',
        headers: expandedMap(config.headers),
        openGetStream: false,
      });
      await client.connect(transport);
    }
    const tools = await client.listTools();
    const info = client.serverInfo;
    return {
      ok: true,
      tools: tools.slice(0, 100).map((tool) => ({
        name: tool.name,
        description: tool.description ? String(tool.description).slice(0, 400) : undefined,
      })),
      server: info ? { name: info.name, version: info.version } : null,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const stderr = stdio?.stderr?.trim().slice(-1_500);
    return { ok: false, tools: [], error: stderr ? `${detail}\n\n${stderr}` : detail };
  } finally {
    await client.close().catch(() => undefined);
  }
}
