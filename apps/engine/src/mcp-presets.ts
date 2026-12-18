import type { McpPresetInfo } from '@howlness/protocol';
import { jiraPresetInfo } from './mcp-jira.js';
import { kubernetesPresetBinary, kubernetesPresetInfo } from './mcp-kubernetes.js';

/**
 * `GET /api/mcp-presets`: the one-click servers Settings → MCP lists. Both start
 * their pinned package through a launcher on PATH (Kubernetes through `npx`,
 * Jira through `uvx`); Jira takes its site from the user's `jiraBaseUrl`
 * setting, which keeps every internal host out of the repository.
 */
export function mcpPresets(input: { jiraUrl: string | null }): McpPresetInfo[] {
  return [
    kubernetesPresetInfo({ binary: kubernetesPresetBinary() }),
    jiraPresetInfo({ jiraUrl: input.jiraUrl }),
  ];
}
