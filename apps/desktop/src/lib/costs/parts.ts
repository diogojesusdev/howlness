import type { CostPart, ToolGroup } from '@howlness/protocol';
import { COST_PARTS, TOOL_GROUPS } from '@howlness/protocol';

/** How each thing the user pays for is named and coloured, the same on every cost view. */
export const PART_INFO: Record<CostPart, { label: string; color: string; tip: string }> = {
  results: { label: 'Tool results', color: 'var(--primary)', tip: 'What tools gave back (files, command output, pages), read again on every model call.' },
  calls: { label: 'Tool calls', color: 'var(--stage-env)', tip: 'The calls themselves, such as the text of an edit: written once, then read again on every model call.' },
  definitions: { label: 'Tool definitions', color: 'var(--stage-pr)', tip: 'The description of every tool the agent may use, sent with each model call.' },
  system: { label: 'System prompt', color: 'var(--ok)', tip: 'The instructions of the backend and of howlness, sent with each model call.' },
  messages: { label: 'Messages and instructions', color: 'var(--error-bright)', tip: 'What you wrote, the replies so far, your instruction files and skills.' },
  output: { label: 'Written output', color: 'var(--stage-propose)', tip: 'What the model wrote: replies and tool calls.' },
  reasoning: { label: 'Reasoning', color: 'var(--muted)', tip: 'What the model thought before it answered.' },
};

export const partSegments = (parts: readonly number[]) => COST_PARTS.map((part, index) => ({
  value: parts[index] ?? 0, label: PART_INFO[part].label, color: PART_INFO[part].color,
}));

const TOOL_LABELS: Record<ToolGroup, string> = {
  files: 'reading files', shell: 'shell', search: 'search', web: 'web', browser: 'browser', mcp: 'MCP servers', other: 'other tools',
};

/** "reading files (58%), shell (26%)": where most tool output came from, or null when there was none. */
export function toolText(tools: readonly number[]): string | null {
  const all = tools.reduce((sum, value) => sum + value, 0);
  if (all <= 0) return null;
  return TOOL_GROUPS.map((group, index) => ({ group, share: (tools[index] ?? 0) / all }))
    .filter((item) => item.share >= 0.1)
    .sort((a, b) => b.share - a.share)
    .slice(0, 2)
    .map((item) => `${TOOL_LABELS[item.group]} (${Math.round(item.share * 100)}%)`)
    .join(', ');
}

/** The part that cost most, for a line about one turn. */
export function mainPart(parts: readonly number[]): string {
  let best = 0;
  parts.forEach((value, index) => { if (value > parts[best]!) best = index; });
  return PART_INFO[COST_PARTS[best]!].label;
}
