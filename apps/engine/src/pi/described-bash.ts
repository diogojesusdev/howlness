import type { createBashToolDefinition, ToolDefinition } from '@earendil-works/pi-coding-agent';

/**
 * PI's own bash tool with one more optional argument: a few words saying what the command is for. The session log shows
 * them instead of the command line (ADR-0067), as it does with the description Copilot's shell tool already asks for.
 * Execution is PI's, untouched: it never sees the extra argument. A session sets no shell path or command prefix, so the
 * tool is built with PI's defaults; pass them here too if one ever does.
 */
export function describedBash(cwd: string, createBash: typeof createBashToolDefinition): ToolDefinition<any> {
  const base = createBash(cwd) as ToolDefinition<any>;
  const parameters = base.parameters as { properties: Record<string, unknown> };
  return {
    ...base,
    parameters: {
      ...parameters,
      properties: {
        ...parameters.properties,
        description: { type: 'string', description: 'What this command does and why, in 4-10 plain words for someone who does not read shell, e.g. "Run the payment tests". Always give it.' },
      },
    },
  } as ToolDefinition<any>;
}
