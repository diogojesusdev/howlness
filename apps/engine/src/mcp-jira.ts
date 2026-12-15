import fs from 'node:fs';
import path from 'node:path';
import type { McpPresetInfo, McpPresetInstallResult, McpServerConfig } from '@howlness/protocol';
import { AssetError } from './assets.js';
import { listMcpServers, saveMcpServer } from './mcp.js';

/**
 * The Jira MCP preset: a one-click install of the pinned PyPI package
 * `mcp-atlassian` through `uvx`, saved as an `onRequest` user entry. Only
 * sessions whose preset or OpenSpec stage lists `jira` get it (the Change
 * master asks for it), and the site URL comes from the user's
 * `settings.jiraBaseUrl`, so no host is baked into howlness.
 *
 * The tokens are written as `${VAR}` placeholders and expanded from the
 * engine's environment when the server starts (Settings → Secrets puts them
 * there): no token value ever reaches mcp.json.
 */
export const JIRA_SERVER_NAME = 'jira';
/**
 * mcp-atlassian 0.24.10, the newest release on PyPI when this pin was written
 * (https://pypi.org/pypi/mcp-atlassian/json, 2026-12-12).
 */
export const JIRA_SERVER_VERSION = '0.24.10';

/** The Jira and Confluence tools token-core allows, and nothing else. */
export const JIRA_TOOLS = [
  'jira_get_issue',
  'jira_search',
  'jira_search_fields',
  'jira_download_attachments',
  'jira_get_project_issue_types',
  'jira_get_create_fields',
  'jira_get_field_options',
  'jira_create_issue',
  'jira_add_comment',
  'jira_update_issue',
  'jira_link_to_epic',
  'jira_create_issue_link',
  'jira_get_link_types',
  'jira_get_project_versions',
  'jira_create_version',
  'jira_get_agile_boards',
  'jira_get_sprints_from_board',
  'jira_get_sprint_issues',
  'jira_add_issues_to_sprint',
  'jira_get_transitions',
  'jira_transition_issue',
  'confluence_get_page',
  'confluence_get_page_children',
  'confluence_get_comments',
  'confluence_get_labels',
  'confluence_search',
  'confluence_download_attachment',
  'confluence_upload_attachment',
  'confluence_create_page',
  'confluence_update_page',
];

/** `uvx` (Windows: `uvx.exe`) as found on PATH, or null. */
export function uvxBinary(
  platform: string = process.platform,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const name = platform === 'win32' ? 'uvx.exe' : 'uvx';
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // not in this folder
    }
  }
  return null;
}

/**
 * The server as it is saved: `uvx` starts the pinned package, the Jira site is
 * the user's setting, and both tokens stay `${VAR}` placeholders. Confluence is
 * optional: without it the Jira tools work and the Confluence ones fail.
 */
export function jiraServerConfig(input: { jiraUrl: string; confluenceUrl?: string | null }): McpServerConfig {
  const env: Record<string, string> = {
    JIRA_URL: input.jiraUrl.trim().replace(/\/+$/, ''),
    JIRA_PERSONAL_TOKEN: '${JIRA_PERSONAL_TOKEN}',
    CONFLUENCE_PERSONAL_TOKEN: '${CONFLUENCE_PERSONAL_TOKEN}',
  };
  const confluence = input.confluenceUrl?.trim();
  if (confluence) env.CONFLUENCE_URL = confluence;
  return {
    type: 'local',
    command: 'uvx',
    args: ['--from', `mcp-atlassian==${JIRA_SERVER_VERSION}`, 'mcp-atlassian'],
    env,
    tools: [...JIRA_TOOLS],
    onRequest: true,
    disabledTools: [],
    description: 'Jira and Confluence (mcp-atlassian). Attached only to the Change master until a preset or stage lists it.',
  };
}

/** Why the preset cannot be installed on this machine, or null. */
function unavailableReason(binary: string | null, jiraUrl: string | null | undefined): string | null {
  if (!binary) return 'uvx is not installed';
  if (!jiraUrl?.trim()) return 'Set the Jira site URL in Settings first';
  return null;
}

export function jiraPresetInfo(options: {
  jiraUrl?: string | null;
  binary?: string | null;
  platform?: string;
  env?: Record<string, string | undefined>;
  exists?: (file: string) => boolean;
} = {}): McpPresetInfo {
  const binary = options.binary !== undefined ? options.binary : uvxBinary(options.platform, options.env);
  const exists = options.exists ?? fs.existsSync;
  let configured = false;
  try {
    configured = listMcpServers('').some((server) => server.name === JIRA_SERVER_NAME && server.origin === 'user');
  } catch {
    configured = false;
  }
  return {
    id: JIRA_SERVER_NAME,
    name: 'Jira',
    description: 'Read and write Jira issues and Confluence pages from a session (mcp-atlassian).',
    version: JIRA_SERVER_VERSION,
    installed: !!binary && exists(binary),
    configured,
    binary: binary ?? null,
    disabledTools: [],
    kubeconfig: null,
    unavailable: unavailableReason(binary, options.jiraUrl),
  };
}

/**
 * `POST /api/mcp-presets/jira/install`: saves the user-level `jira` entry with
 * the site URL from the settings. `uvx` fetches the pinned package on the first
 * start, so this installs nothing and never touches the network.
 */
export async function installJiraPreset(options: {
  jiraUrl?: string | null;
  confluenceUrl?: string | null;
  binary?: string | null;
  platform?: string;
  env?: Record<string, string | undefined>;
  exists?: (file: string) => boolean;
} = {}): Promise<McpPresetInstallResult> {
  const before = jiraPresetInfo(options);
  if (before.unavailable) throw new AssetError(before.unavailable);
  const env = options.env ?? process.env;
  const server = saveMcpServer({
    name: JIRA_SERVER_NAME,
    config: jiraServerConfig({
      jiraUrl: options.jiraUrl ?? '',
      // The placeholder follows an environment whose Confluence site changes, and
      // an entry without it leaves the Confluence tools off.
      confluenceUrl: options.confluenceUrl ?? (env.CONFLUENCE_URL?.trim() ? '${CONFLUENCE_URL}' : undefined),
    }),
    target: 'user',
    preset: 'jira',
    cwd: '',
  });
  return { preset: jiraPresetInfo(options), server };
}
