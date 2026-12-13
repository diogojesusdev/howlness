import fs from 'node:fs';
import path from 'node:path';
import type { McpServerConfig } from '@howlness/protocol';
import { AssetError } from './assets.js';
import { readAgent } from './agents.js';
import { getMcpServer } from './mcp.js';
import { readSkill } from './skills.js';

export type ViewableKind = 'skill' | 'agent' | 'mcp';

export interface ResourceView {
  kind: ViewableKind;
  name: string;
  /** The file that defines it, or null for one that ships embedded in howlness. */
  path: string | null;
  /** The folder "open in Explorer" shows, or null when there is no file on disk. */
  dir: string | null;
  /** What the read-only viewer renders, as Markdown. */
  markdown: string;
}

export function parseViewableKind(value: unknown): ViewableKind {
  if (value === 'skill' || value === 'agent' || value === 'mcp') return value;
  throw new AssetError('kind must be skill, agent or mcp', 400);
}

/** The values a server's file keeps secret (environment and headers) are named, never shown. */
function redacted(config: McpServerConfig): McpServerConfig {
  const hide = (map?: Record<string, string>) => (map ? Object.fromEntries(Object.keys(map).map((key) => [key, '••••••'])) : undefined);
  const copy: McpServerConfig = { ...config };
  if (config.env) copy.env = hide(config.env);
  if (config.headers) copy.headers = hide(config.headers);
  return copy;
}

function existingFile(file: string | null | undefined): string | null {
  return file && path.isAbsolute(file) && fs.existsSync(file) ? file : null;
}

/** One skill, agent or MCP server as a read-only document plus where it lives. Resolved by name, never by a caller's path. */
export function viewResource(kind: ViewableKind, name: string, cwd: string, scopeId?: string | null): ResourceView {
  if (kind === 'skill') {
    const skill = readSkill(cwd, name);
    const file = existingFile(skill.path);
    return { kind, name: skill.name, path: file, dir: file ? path.dirname(file) : null, markdown: skill.content };
  }
  if (kind === 'agent') {
    const agent = readAgent(cwd, name);
    const file = existingFile(agent.path);
    return { kind, name: agent.name, path: file, dir: file ? path.dirname(file) : null, markdown: agent.content };
  }
  const server = getMcpServer(cwd, name, scopeId);
  const file = existingFile(server.source);
  const lines = [
    `# ${server.name}`,
    '',
    `${server.transport === 'stdio' ? 'Program' : 'Remote'} · ${server.origin} · ${server.enabled ? 'on' : 'off'}${server.trusted ? '' : ' · not trusted'}`,
    '',
    `Defined in \`${server.source}\``,
    '',
    '```json',
    JSON.stringify({ [server.name]: redacted(server.config) }, null, 2),
    '```',
    '',
    '_Environment and header values are hidden here._',
  ];
  return { kind, name: server.name, path: file, dir: file ? path.dirname(file) : null, markdown: lines.join('\n') };
}
